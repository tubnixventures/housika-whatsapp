// DORMANT: Bearer-token auth for worker-to-service calls, currently unwired
// from the routes (domain-only mode). Kept so it can be re-enabled later.

import { timingSafeEqual } from "node:crypto";
import type { Context, Next } from "hono";
import { getServiceApiKeys, isPublicTestingMode } from "./config.js";

function matchesAnyKey(provided: string, keys: string[]): boolean {
  const providedBuf = Buffer.from(provided, "utf8");
  let match = false;
  for (const key of keys) {
    const keyBuf = Buffer.from(key, "utf8");
    if (keyBuf.length !== providedBuf.length) continue;
    if (timingSafeEqual(keyBuf, providedBuf)) match = true;
  }
  return match;
}

export async function serviceAuth(c: Context, next: Next): Promise<Response | void> {
  if (isPublicTestingMode()) {
    await next();
    return;
  }
  const header = c.req.header("Authorization") ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    return c.json(
      {
        success: false,
        error: "Missing or invalid Authorization header. Use: Bearer <SERVICE_API_KEY>.",
        code: "UNAUTHORIZED",
      },
      401
    );
  }
  let keys: string[];
  try {
    keys = getServiceApiKeys();
  } catch {
    return c.json(
      { success: false, error: "WhatsApp service is not configured.", code: "SERVICE_MISCONFIGURED" },
      503
    );
  }
  if (!matchesAnyKey(token, keys)) {
    return c.json({ success: false, error: "Invalid service API key.", code: "UNAUTHORIZED" }, 401);
  }
  await next();
}
