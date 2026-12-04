import type { ServerWebSocket } from "bun";
import { handleSnapshotRequest } from "./snapshots";

type Frame = string | Buffer;
type SocketData = {
  address: string;
  headers: Record<string, string>;
  upstream?: WebSocket;
  pending: Frame[];
  pendingBytes: number;
};

const maxPendingBytes = 1024 * 1024;
const hopHeaders = [
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
];

function withoutHopHeaders(source: Headers) {
  const headers = new Headers(source);
  for (const name of (headers.get("connection") || "").split(",")) {
    if (name.trim()) headers.delete(name.trim());
  }
  for (const name of hopHeaders) headers.delete(name);
  return headers;
}

const windowScript = '<script type="module" src="/grist-window.mjs"></script>';

function rewritePageAssets(response: Response, pageUrl: URL) {
  // acdev 1.2.3 resolves classic scripts and styles without the HTML <base>.
  // Grist serves them from its versioned base path, such as /v/unknown/.
  let assetBase = pageUrl;
  const rewriter = new HTMLRewriter().on("base[href]", {
    element(element) {
      const href = element.getAttribute("href");
      if (href) assetBase = new URL(href, pageUrl);
    },
  });
  for (const [selector, attribute] of [["script[src]", "src"], ["link[href]", "href"], ["img[src]", "src"]]) {
    rewriter.on(selector, {
      element(element) {
        const value = element.getAttribute(attribute);
        if (value && !value.startsWith("#")) {
          try {
            element.setAttribute(attribute, new URL(value, assetBase).href);
          } catch {}
        }
      },
    });
  }
  if (pageUrl.hostname === "acde.local") {
    rewriter.on("head", { element: head => head.append(windowScript, { html: true }) });
  }
  return rewriter.transform(response);
}

export function gristProxy(
  getAddress: () => Promise<string>,
  publicOrigin: string,
  dataDir?: string,
  onUpstreamError?: () => void,
) {
  const publicUrl = new URL(publicOrigin);
  let localSession: { address: string; cookie: Promise<string> } | undefined;
  async function getLocalSession(address: string) {
    if (localSession?.address !== address) {
      const cookie = (async () => {
        const login = await fetch(new URL("/login?next=%2F", address), {
          headers: { host: publicUrl.host },
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        });
        await login.body?.cancel();
        const sessionCookie = login.headers.getSetCookie().find(value => value.startsWith("dopame_grist="));
        if (!sessionCookie) throw new Error("Could not initialize the local Grist profile.");
        return sessionCookie.split(";")[0];
      })();
      localSession = { address, cookie };
      void cookie.catch(() => {
        if (localSession?.cookie === cookie) localSession = undefined;
      });
    }
    return localSession.cookie;
  }

  return {
    async fetch(request: Request, server: Bun.Server<SocketData>) {
      try {
        const incoming = new URL(request.url);
        if (publicUrl.hostname === "acde.local" && request.method === "GET" &&
          incoming.pathname === "/" && !request.headers.has("upgrade")) {
          // The window must see the organization in its own location before
          // Grist starts its client router.
          return new Response(
            '<!doctype html><meta charset="utf-8"><title>Grist</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a}.card{padding:24px 32px;border-radius:14px;background:#fff;border:1px solid #e2e8f0;box-shadow:0 10px 30px rgba(15,23,42,.06);text-align:center}.dot{width:10px;height:10px;border-radius:50%;background:#16b378;margin:0 auto 12px}a{color:#129664;text-decoration:none;font-weight:600}</style><div class="card"><div class="dot"></div><div>Opening Grist…</div><p style="margin:8px 0 0"><a href="/o/docs/">Open Grist</a></p></div>' + windowScript,
            { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
          );
        }
        const address = await getAddress();
        // Dopame windows share a single local user. Keep its signed session
        // on the private proxy so window navigations do not depend on redirects
        // or browser cookie storage.
        const localCookie = publicUrl.hostname === "acde.local" ? await getLocalSession(address) : undefined;
        if (dataDir && incoming.pathname.startsWith("/_dopame/api/")) {
          const handled = await handleSnapshotRequest({
            request,
            pathname: incoming.pathname,
            dataDir,
            upstreamOrigin: address,
            publicHost: publicUrl.host,
            cookie: localCookie ?? request.headers.get("cookie") ?? undefined,
          });
          if (handled) return handled;
        }
        const windowRequest = publicUrl.hostname === "acde.local" && request.headers.has("acde-window");
        const target = new URL(address);
        target.pathname = incoming.pathname;
        target.search = incoming.search;

        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          target.protocol = "ws:";
          const headers: Record<string, string> = { host: publicUrl.host };
          for (const name of ["cookie", "origin", "user-agent"]) {
            const value = request.headers.get(name);
            if (value) headers[name] = value;
          }
          if (localCookie) headers.cookie = localCookie;
          if (windowRequest) headers.origin = publicOrigin;
          if (server.upgrade(request, {
            data: { address: target.href, headers, pending: [], pendingBytes: 0 },
          })) return;
          return new Response("Could not upgrade the Grist connection.", { status: 400 });
        }

        const headers = withoutHopHeaders(request.headers);
        if (localCookie) headers.set("cookie", localCookie);
        if (windowRequest && headers.has("origin")) headers.set("origin", publicOrigin);
        headers.set("host", publicUrl.host);
        headers.set("x-forwarded-host", publicUrl.host);
        headers.set("x-forwarded-proto", publicUrl.protocol.slice(0, -1));
        headers.set("accept-encoding", "identity");
        let upstream = await fetch(target, {
          method: request.method,
          headers,
          body: request.body,
          redirect: "manual",
          signal: request.signal,
        });
        if (upstream.status === 404 && request.method === "GET") {
          const imgMatch = incoming.pathname.match(/^\/o\/[^/]+(\/img\/.+)$/);
          if (imgMatch) {
            await upstream.body?.cancel();
            const fallback = new URL(address);
            fallback.pathname = `/v/unknown${imgMatch[1]}`;
            fallback.search = incoming.search;
            upstream = await fetch(fallback, {
              method: "GET",
              headers,
              redirect: "manual",
              signal: request.signal,
            });
          }
        }
        const responseHeaders = withoutHopHeaders(upstream.headers);
        if (responseHeaders.has("content-encoding")) {
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        }
        const location = responseHeaders.get("location");
        if (location) {
          const redirect = new URL(location, target);
          if (redirect.origin === target.origin || redirect.origin === publicOrigin) {
            responseHeaders.set("location", redirect.pathname + redirect.search + redirect.hash);
          }
        }
        const html = upstream.body && responseHeaders.get("content-type")?.startsWith("text/html") &&
          !responseHeaders.has("content-disposition");
        if (html) responseHeaders.delete("content-length");
        const response = new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
        return html ? rewritePageAssets(response, new URL(publicOrigin + incoming.pathname + incoming.search)) : response;
      } catch (error) {
        onUpstreamError?.();
        return new Response(error instanceof Error ? error.message : String(error), {
          status: 503,
          headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    },
    websocket: {
      open(socket: ServerWebSocket<SocketData>) {
        const upstream = new WebSocket(socket.data.address, { headers: socket.data.headers });
        upstream.binaryType = "arraybuffer";
        socket.data.upstream = upstream;
        upstream.onopen = () => {
          for (const frame of socket.data.pending) upstream.send(frame);
          socket.data.pending = [];
          socket.data.pendingBytes = 0;
        };
        upstream.onmessage = event => socket.send(event.data);
        upstream.onerror = () => {
          onUpstreamError?.();
          socket.close(1011, "Grist connection failed");
        };
        upstream.onclose = event => {
          if (event.code !== 1000) onUpstreamError?.();
          const code = event.code === 1000 || (event.code >= 3000 && event.code <= 4999) ? event.code : 1011;
          socket.close(code, event.reason);
        };
      },
      message(socket: ServerWebSocket<SocketData>, frame: Frame) {
        const upstream = socket.data.upstream;
        if (upstream?.readyState === WebSocket.OPEN) {
          upstream.send(frame);
        } else if (upstream?.readyState === WebSocket.CONNECTING) {
          const bytes = Buffer.byteLength(frame);
          if (socket.data.pendingBytes + bytes > maxPendingBytes) {
            socket.close(1009, "Grist connection buffer exceeded");
            return;
          }
          socket.data.pending.push(typeof frame === "string" ? frame : Buffer.from(frame));
          socket.data.pendingBytes += bytes;
        }
      },
      close(socket: ServerWebSocket<SocketData>) {
        socket.data.upstream?.close();
      },
    },
  };
}
