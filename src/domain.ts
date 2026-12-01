// Caller-domain guard: only housika.co.ke (and its subdomains) may call
// the /v1 API. The Cloudflare Workers assert this with an `Origin` header
// on every call (see clients/worker-client.ts).
//
// Honest caveat: server-to-server, `Origin` is self-asserted and spoofable,
// so a determined caller can fake it. This guard rejects casual off-domain
// traffic; re-enable the dormant Bearer auth in src/auth.ts for strong
// authentication.

import type { Context, Next } from "hono";
import { ALLOWED_CALLER_DOMAINS, isPublicTestingMode } from "./config.js";

function hostnameAllowed(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  return ALLOWED_CALLER_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** True when the value is an http(s) URL on an allowed domain. */
export function isAllowedCallerOrigin(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password) return false;
  return hostnameAllowed(url.hostname);
}

export async function domainGuard(c: Context, next: Next): Promise<Response | void> {
  if (isPublicTestingMode()) {
    await next();
    return;
  }
  const origin = c.req.header("Origin") || c.req.header("Referer") || "";
  if (!isAllowedCallerOrigin(origin)) {
    return c.json(
      {
        success: false,
        error: "Calls must originate from housika.co.ke.",
        code: "FORBIDDEN_ORIGIN",
      },
      403
    );
  }
  await next();
}
