import { afterEach, describe, expect, test } from "bun:test";
import { gristProxy } from "../src/proxy";

const servers: Array<ReturnType<typeof Bun.serve>> = [];

function startServer(options: Parameters<typeof Bun.serve>[0]) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", ...options });
  servers.push(server);
  return server;
}

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop(true);
  }
});

describe("gristProxy", () => {
  test("serves startup page on acde.local root without invoking upstream", async () => {
    let started = false;
    const proxy = startServer(
      gristProxy(async () => {
        started = true;
        return "http://127.0.0.1:1";
      }, "http://acde.local"),
    );

    const response = await fetch(`${proxy.url.origin}/`);
    expect(response.status).toBe(200);
    expect(started).toBe(false);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain('href="/o/docs/"');
    expect(html).toContain('<script type="module" src="/grist-window.mjs"></script>');
  });

  test("rewrites HTML assets against base href, injects window script, and reuses local session cookie", async () => {
    let loginCalls = 0;
    let seenCookie: string | null = null;
    let seenOrigin: string | null = null;

    const upstream = startServer({
      fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/login") {
          loginCalls += 1;
          return new Response(null, {
            status: 302,
            headers: {
              location: "/",
              "set-cookie": "dopame_grist=test-session-token; Path=/; HttpOnly",
            },
          });
        }
        if (url.pathname === "/o/docs/") {
          seenCookie = request.headers.get("cookie");
          seenOrigin = request.headers.get("origin");
          return new Response(
            '<!doctype html><html><head><base href="/v/1.7.23/"><link rel="stylesheet" href="bundle.css"><script src="main.bundle.js"></script></head><body><img src="img/logo.png"><img src="#keep"></body></html>',
            { headers: { "content-type": "text/html; charset=utf-8" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    const proxy = startServer(gristProxy(async () => upstream.url.origin, "http://acde.local"));

    const first = await fetch(`${proxy.url.origin}/o/docs/`, {
      headers: { "acde-window": "1", origin: "null" },
    });
    expect(first.status).toBe(200);
    const html = await first.text();
    expect(html).toContain('href="http://acde.local/v/1.7.23/bundle.css"');
    expect(html).toContain('src="http://acde.local/v/1.7.23/main.bundle.js"');
    expect(html).toContain('src="http://acde.local/v/1.7.23/img/logo.png"');
    expect(html).toContain('src="#keep"');
    expect(html).toContain('<script type="module" src="/grist-window.mjs"></script>');
    expect(seenCookie).toBe("dopame_grist=test-session-token");
    expect(seenOrigin).toBe("http://acde.local");

    const second = await fetch(`${proxy.url.origin}/o/docs/`);
    await second.text();
    expect(loginCalls).toBe(1);
  });

  test("rewrites upstream redirects to relative paths and streams binary downloads untouched", async () => {
    const xlsxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const upstream = startServer({
      fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/login") {
          return new Response(null, {
            status: 302,
            headers: { "set-cookie": "dopame_grist=dl-token; Path=/" },
          });
        }
        if (url.pathname === "/o/docs/redirect") {
          return new Response(null, {
            status: 302,
            headers: { location: `${url.origin}/o/docs/doc123?tab=1#top` },
          });
        }
        if (url.pathname === "/api/docs/doc123/download/xlsx") {
          return new Response(xlsxBytes, {
            headers: {
              "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              "content-disposition": 'attachment; filename="Budget.xlsx"',
            },
          });
        }
        return new Response("ok");
      },
    });

    const proxy = startServer(gristProxy(async () => upstream.url.origin, "http://acde.local"));

    const redirect = await fetch(`${proxy.url.origin}/o/docs/redirect`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("/o/docs/doc123?tab=1#top");

    const download = await fetch(`${proxy.url.origin}/api/docs/doc123/download/xlsx`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="Budget.xlsx"');
    const body = new Uint8Array(await download.arrayBuffer());
    expect(body).toEqual(xlsxBytes);
  });

  test("proxies WebSocket messages and forwards local session cookie", async () => {
    let wsCookie: string | null = null;
    const upstream = startServer({
      fetch(request, server) {
        const url = new URL(request.url);
        if (url.pathname === "/login") {
          return new Response(null, {
            status: 302,
            headers: { "set-cookie": "dopame_grist=ws-token; Path=/" },
          });
        }
        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          wsCookie = request.headers.get("cookie");
          if (server.upgrade(request)) return;
        }
        return new Response("ok");
      },
      websocket: {
        message(ws, message) {
          ws.send(`echo:${message}`);
        },
      },
    });

    const proxy = startServer(gristProxy(async () => upstream.url.origin, "http://acde.local"));
    const wsUrl = proxy.url.origin.replace(/^http/, "ws") + "/o/docs/ws";

    const reply = await new Promise<string>((resolve, reject) => {
      const client = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        client.close();
        reject(new Error("WebSocket timed out"));
      }, 3000);
      client.onopen = () => client.send("hello");
      client.onmessage = event => {
        clearTimeout(timer);
        client.close();
        resolve(String(event.data));
      };
      client.onerror = () => {
        clearTimeout(timer);
        reject(new Error("WebSocket error"));
      };
    });

    expect(reply).toBe("echo:hello");
    expect(wsCookie).toBe("dopame_grist=ws-token");
  });

  test("returns 503 with no-store when upstream startup fails", async () => {
    const proxy = startServer(
      gristProxy(async () => {
        throw new Error("Grist failed to boot");
      }, "http://acde.local"),
    );

    const response = await fetch(`${proxy.url.origin}/o/docs/`);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Grist failed to boot");
  });
});
