import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gristProxy } from "../src/proxy";
import {
  buildFormulaFromTemplate,
  extractDocIdFromUrl,
  parseJsonTable,
  profileTable,
  profileToMarkdown,
  recordsToMarkdown,
} from "../public/dopame-tools.mjs";

const servers: Array<ReturnType<typeof Bun.serve>> = [];
const tempDirs: string[] = [];

function startServer(options: Parameters<typeof Bun.serve>[0]) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", ...options });
  servers.push(server);
  return server;
}

afterEach(async () => {
  while (servers.length > 0) servers.pop()?.stop(true);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("dopame-tools", () => {
  test("parseJsonTable infers column types and sanitizes IDs", () => {
    const parsed = parseJsonTable(JSON.stringify([
      { Item: "Apple", Price: 12.5, InStock: true },
      { Item: "Book", Price: 30, InStock: false },
    ]), "Orders 2026");

    expect(parsed.tableId).toBe("Orders_2026");
    expect(parsed.columns).toEqual([
      { id: "Item", label: "Item", type: "Text" },
      { id: "Price", label: "Price", type: "Numeric" },
      { id: "InStock", label: "InStock", type: "Bool" },
    ]);
    expect(parsed.records.length).toBe(2);
    expect(parsed.records[0].fields).toEqual({ Item: "Apple", Price: 12.5, InStock: true });
  });

  test("recordsToMarkdown escapes pipes and newlines", () => {
    const md = recordsToMarkdown(
      [{ id: "Name", label: "Name" }, { id: "Note", label: "Note" }],
      [{ fields: { Name: "A|B", Note: "line1\nline2" } }],
    );
    expect(md).toContain("| Name | Note |");
    expect(md).toContain("| A\\|B | line1<br>line2 |");
  });

  test("profileTable computes missing rate, duplicates, errors, and numeric stats", () => {
    const profile = profileTable(
      "Orders",
      [
        { id: "Item", label: "Item", type: "Text" },
        { id: "Amount", label: "Amount", type: "Numeric" },
        { id: "Calc", label: "Calc", type: "Numeric", isFormula: true },
      ],
      [
        { fields: { Item: "Apple", Amount: 10, Calc: 20 } },
        { fields: { Item: "Apple", Amount: 30, Calc: ["E", "ZeroDivisionError"] } },
        { fields: { Item: "", Amount: null, Calc: 40 } },
      ],
    );

    expect(profile.totalRows).toBe(3);
    expect(profile.columns[0].duplicateCount).toBe(1);
    expect(profile.columns[0].emptyCount).toBe(1);
    expect(profile.columns[1].stats).toEqual({ min: 10, max: 30, sum: 40, avg: 20 });
    expect(profile.columns[2].errorCount).toBe(1);

    const md = profileToMarkdown(profile);
    expect(md).toContain("# Data Quality Report: Orders");
    expect(md).toContain("min=10, max=30, avg=20, sum=40");
  });

  test("buildFormulaFromTemplate generates valid Grist Python formulas", () => {
    expect(buildFormulaFromTemplate("multiply", { colA: "Price", colB: "Qty" })).toEqual({
      formula: "$Price * $Qty",
      type: "Numeric",
    });
    expect(buildFormulaFromTemplate("tax", { colA: "Price", param: "0.1" })).toEqual({
      formula: "round($Price * (1 + 0.1), 2)",
      type: "Numeric",
    });
    expect(buildFormulaFromTemplate("threshold", { colA: "Total", param: "500" })).toEqual({
      formula: '"High" if ($Total or 0) >= 500 else "Normal"',
      type: "Text",
    });
    expect(buildFormulaFromTemplate("concat", { colA: "First", colB: "Last", param: " " })).toEqual({
      formula: 'str($First or "") + " " + str($Last or "")',
      type: "Text",
    });
  });

  test("extractDocIdFromUrl handles Grist doc paths and excludes home routes", () => {
    expect(extractDocIdFromUrl("/o/docs/doc/abc123XYZ/p/1", undefined)).toBe("abc123XYZ");
    expect(extractDocIdFromUrl("/o/docs/9LKJYMmgN9JET7Tf/Budget", undefined)).toBe("9LKJYMmgN9JET7Tf");
    expect(extractDocIdFromUrl("/o/docs/", undefined)).toBeNull();
    expect(extractDocIdFromUrl("/o/docs/templates", undefined)).toBeNull();
  });
});

describe("Dopame snapshot backend API", () => {
  test("creates, lists, downloads, restores, and deletes local snapshots", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "grist-snap-test-"));
    tempDirs.push(dataDir);

    const fakeGristBytes = new Uint8Array([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74]);
    let importedName = "";

    const upstream = startServer({
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/login") {
          return new Response(null, {
            status: 302,
            headers: { "set-cookie": "dopame_grist=snap-token; Path=/" },
          });
        }
        if (url.pathname === "/api/docs/docAlpha123/download") {
          return new Response(fakeGristBytes, {
            headers: { "content-type": "application/x-sqlite3" },
          });
        }
        if (url.pathname === "/api/orgs") {
          return Response.json([{ id: 1, name: "Personal" }]);
        }
        if (url.pathname === "/api/orgs/1/workspaces") {
          return Response.json([{ id: 10, name: "Home" }]);
        }
        if (url.pathname === "/api/workspaces/10/import" && request.method === "POST") {
          const form = await request.formData();
          importedName = String(form.get("documentName") ?? "");
          return Response.json({ id: "restoredDoc999", title: importedName });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const proxy = startServer(gristProxy(async () => upstream.url.origin, "http://acde.local", dataDir));

    // Create snapshot
    const createRes = await fetch(`${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ note: "Before formula edit" }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json() as { snapshot: { id: string; note: string; sizeBytes: number } };
    expect(created.snapshot.note).toBe("Before formula edit");
    expect(created.snapshot.sizeBytes).toBe(fakeGristBytes.byteLength);

    // List snapshots
    const listRes = await fetch(`${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots`);
    expect(listRes.status).toBe(200);
    const listed = await listRes.json() as { snapshots: Array<{ id: string }> };
    expect(listed.snapshots.length).toBe(1);
    expect(listed.snapshots[0].id).toBe(created.snapshot.id);

    // Download snapshot
    const dlRes = await fetch(
      `${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots/${created.snapshot.id}/download`,
    );
    expect(dlRes.status).toBe(200);
    expect(new Uint8Array(await dlRes.arrayBuffer())).toEqual(fakeGristBytes);

    // Restore snapshot as a new document
    const restoreRes = await fetch(
      `${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots/${created.snapshot.id}/restore`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documentName: "Budget Restored" }),
      },
    );
    expect(restoreRes.status).toBe(201);
    const restored = await restoreRes.json() as { docId: string; title: string; url: string };
    expect(restored).toEqual({
      docId: "restoredDoc999",
      title: "Budget Restored",
      url: "/o/docs/doc/restoredDoc999",
    });
    expect(importedName).toBe("Budget Restored");

    // Delete snapshot
    const delRes = await fetch(
      `${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots/${created.snapshot.id}`,
      { method: "DELETE" },
    );
    expect(delRes.status).toBe(200);
    const afterDel = await (await fetch(`${proxy.url.origin}/_dopame/api/docs/docAlpha123/snapshots`)).json() as {
      snapshots: unknown[];
    };
    expect(afterDel.snapshots.length).toBe(0);
  });
});
