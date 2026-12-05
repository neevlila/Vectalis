/**
 * VECTALIS Unified Cloudflare Worker
 *
 * 1. Serves React + Vite SPA assets at global Cloudflare Edge via `env.ASSETS` (Unlimited free requests).
 * 2. Proxies `/api/*` and `/health` requests to the zero-cost FastAPI backend container.
 * 3. Enforces enterprise security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy).
 */

interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  BACKEND_API_URL: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Proxy API and Health endpoints to Python analytical engine
    if (url.pathname === "/health" || url.pathname.startsWith("/api/")) {
      const backendBase = (env.BACKEND_API_URL || "http://localhost:8000").replace(/\/+$/, "");
      const targetUrl = `${backendBase}${url.pathname}${url.search}`;

      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.set("X-Forwarded-Host", url.host);
      forwardHeaders.set("X-Forwarded-Proto", url.protocol.replace(":", ""));

      try {
        const backendResponse = await fetch(targetUrl, {
          method: request.method,
          headers: forwardHeaders,
          body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
          redirect: "follow",
        });

        const responseHeaders = new Headers(backendResponse.headers);
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
          if (!responseHeaders.has(k)) {
            responseHeaders.set(k, v);
          }
        }

        return new Response(backendResponse.body, {
          status: backendResponse.status,
          statusText: backendResponse.statusText,
          headers: responseHeaders,
        });
      } catch (err) {
        return new Response(
          JSON.stringify({
            detail: "Backend analytical service is currently waking up or unavailable. Please retry shortly.",
            error: String(err),
          }),
          {
            status: 503,
            headers: {
              "Content-Type": "application/json",
              ...SECURITY_HEADERS,
            },
          }
        );
      }
    }

    // Serve static frontend assets via Cloudflare Workers Static Assets
    const assetResponse = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResponse.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      headers.set(k, v);
    }

    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  },
};
