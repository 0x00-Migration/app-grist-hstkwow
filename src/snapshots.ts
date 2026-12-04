import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type SnapshotMeta = {
  id: string;
  docId: string;
  note: string;
  createdAt: string;
  sizeBytes: number;
};

const safeIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

function assertSafeId(value: string, label: string) {
  if (!safeIdPattern.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function handleSnapshotRequest(options: {
  request: Request;
  pathname: string;
  dataDir: string;
  upstreamOrigin: string;
  publicHost: string;
  cookie?: string;
}): Promise<Response | undefined> {
  const { request, pathname, dataDir, upstreamOrigin, publicHost, cookie } = options;
  const listMatch = pathname.match(/^\/_dopame\/api\/docs\/([^/]+)\/snapshots$/);
  const itemMatch = pathname.match(/^\/_dopame\/api\/docs\/([^/]+)\/snapshots\/([^/]+)(?:\/(restore|download))?$/);
  if (!listMatch && !itemMatch) return undefined;

  const upstreamHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = { host: publicHost };
    if (cookie) headers.cookie = cookie;
    return headers;
  };

  try {
    if (listMatch) {
      const docId = assertSafeId(decodeURIComponent(listMatch[1]), "docId");
      const dir = join(dataDir, "dopame-snapshots", docId);

      if (request.method === "GET") {
        const entries = await readdir(dir).catch(() => [] as string[]);
        const snapshots: SnapshotMeta[] = [];
        for (const name of entries) {
          if (!name.endsWith(".json")) continue;
          try {
            const raw = await readFile(join(dir, name), "utf8");
            const meta = JSON.parse(raw) as SnapshotMeta;
            if (meta?.id && meta.docId === docId) snapshots.push(meta);
          } catch {}
        }
        snapshots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return jsonResponse({ snapshots });
      }

      if (request.method === "POST") {
        let note = "";
        try {
          const body = await request.json() as { note?: unknown };
          if (typeof body?.note === "string") note = body.note.trim().slice(0, 120);
        } catch {}

        const download = await fetch(new URL(`/api/docs/${encodeURIComponent(docId)}/download`, upstreamOrigin), {
          headers: upstreamHeaders(),
          signal: request.signal,
        });
        if (!download.ok) {
          return jsonResponse({ error: `Failed to export document (HTTP ${download.status}).` }, download.status);
        }
        const bytes = new Uint8Array(await download.arrayBuffer());
        const now = new Date();
        const id = `${now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}`;
        const meta: SnapshotMeta = {
          id,
          docId,
          note: note || "Manual snapshot",
          createdAt: now.toISOString(),
          sizeBytes: bytes.byteLength,
        };
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, `${id}.grist`), bytes);
        await writeFile(join(dir, `${id}.json`), JSON.stringify(meta, null, 2));
        return jsonResponse({ snapshot: meta }, 201);
      }

      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    if (itemMatch) {
      const docId = assertSafeId(decodeURIComponent(itemMatch[1]), "docId");
      const snapshotId = assertSafeId(decodeURIComponent(itemMatch[2]), "snapshotId");
      const action = itemMatch[3];
      const dir = join(dataDir, "dopame-snapshots", docId);
      const filePath = join(dir, `${snapshotId}.grist`);
      const metaPath = join(dir, `${snapshotId}.json`);

      if (!action && request.method === "DELETE") {
        await Promise.all([
          rm(filePath, { force: true }),
          rm(metaPath, { force: true }),
        ]);
        return jsonResponse({ deleted: snapshotId });
      }

      if (action === "download" && request.method === "GET") {
        const info = await stat(filePath).catch(() => undefined);
        if (!info?.isFile()) return jsonResponse({ error: "Snapshot not found." }, 404);
        const bytes = await readFile(filePath);
        return new Response(bytes, {
          status: 200,
          headers: {
            "Content-Type": "application/x-sqlite3",
            "Content-Disposition": `attachment; filename="${docId}-${snapshotId}.grist"`,
            "Cache-Control": "no-store",
          },
        });
      }

      if (action === "restore" && request.method === "POST") {
        const bytes = await readFile(filePath).catch(() => undefined);
        if (!bytes) return jsonResponse({ error: "Snapshot not found." }, 404);
        let documentName = `Restored-${snapshotId.slice(0, 14)}`;
        try {
          const body = await request.json() as { documentName?: unknown };
          if (typeof body?.documentName === "string" && body.documentName.trim()) {
            documentName = body.documentName.trim().slice(0, 100);
          }
        } catch {}

        const orgsRes = await fetch(new URL("/api/orgs", upstreamOrigin), { headers: upstreamHeaders() });
        if (!orgsRes.ok) return jsonResponse({ error: "Could not read organizations." }, 502);
        const orgs = await orgsRes.json() as Array<{ id: number }>;
        if (!orgs.length) return jsonResponse({ error: "No organization available." }, 404);

        const wsRes = await fetch(new URL(`/api/orgs/${orgs[0].id}/workspaces`, upstreamOrigin), {
          headers: upstreamHeaders(),
        });
        if (!wsRes.ok) return jsonResponse({ error: "Could not read workspaces." }, 502);
        const workspaces = await wsRes.json() as Array<{ id: number }>;
        if (!workspaces.length) return jsonResponse({ error: "No workspace available." }, 404);

        const form = new FormData();
        form.append("upload", new Blob([bytes], { type: "application/x-sqlite3" }), `${documentName}.grist`);
        form.append("documentName", documentName);

        const importRes = await fetch(new URL(`/api/workspaces/${workspaces[0].id}/import`, upstreamOrigin), {
          method: "POST",
          headers: upstreamHeaders(),
          body: form,
          signal: request.signal,
        });
        if (!importRes.ok) {
          return jsonResponse({ error: `Snapshot restore failed (HTTP ${importRes.status}).` }, importRes.status);
        }
        const imported = await importRes.json() as { id: string; title?: string };
        return jsonResponse({
          docId: imported.id,
          title: imported.title ?? documentName,
          url: `/o/docs/doc/${imported.id}`,
        }, 201);
      }

      return jsonResponse({ error: "Not found." }, 404);
    }
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 400);
  }

  return undefined;
}
