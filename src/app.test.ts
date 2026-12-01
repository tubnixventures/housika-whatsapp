import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./app.js";
import { getServiceApiKeys, setPublicTestingMode } from "./config.js";
import { isAllowedCallerOrigin } from "./domain.js";

// Keep Infobip unconfigured so guard-pass cases stop at INFOBIP_CONFIG
// without touching the network. node --test isolates files per process.
delete process.env.INFOBIP_API_KEY;
// Guard tests below verify PRODUCTION behavior, so testing mode starts off.
setPublicTestingMode(false);

const KEY = getServiceApiKeys()[0] as string;
const app = createApp();

const postOtp = (init: { token?: string; origin?: string; referer?: string }) =>
  app.request("/v1/whatsapp/otp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(init.origin ? { origin: init.origin } : {}),
      ...(init.referer ? { referer: init.referer } : {}),
    },
    body: JSON.stringify({ to: "0712345678", otp: "123456" }),
  });

describe("public routes", () => {
  it("serves /health and / without auth or origin", async () => {
    assert.equal((await app.request("/health")).status, 200);
    assert.equal((await app.request("/")).status, 200);
  });
});

describe("domain guard", () => {
  it("rejects calls without an origin", async () => {
    const res = await postOtp({ token: KEY });
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code: string }).code, "FORBIDDEN_ORIGIN");
  });

  it("rejects off-domain origins", async () => {
    for (const origin of ["https://evil.com", "https://housika.co.ke.evil.com", "https://housika-co.ke"]) {
      const res = await postOtp({ token: KEY, origin });
      assert.equal(res.status, 403);
    }
  });

  it("accepts housika.co.ke and subdomains", async () => {
    for (const origin of ["https://housika.co.ke", "https://admin.housika.co.ke", "https://housika.co.ke/"]) {
      const res = await postOtp({ token: KEY, origin });
      // 503 INFOBIP_CONFIG proves the guard passed and the handler ran.
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, "INFOBIP_CONFIG");
    }
  });

  it("falls back to Referer when Origin is absent", async () => {
    const res = await postOtp({ token: KEY, referer: "https://admin.housika.co.ke/whatsapp" });
    assert.equal(res.status, 503);
  });

  it("ignores Bearer tokens (auth currently unwired)", async () => {
    const res = await postOtp({ token: "wrong-key-0123456789", origin: "https://housika.co.ke" });
    assert.equal(res.status, 503);
  });
});

describe("public testing mode", () => {
  it("accepts requests without any auth or origin headers", async () => {
    setPublicTestingMode(true);
    try {
      const res = await postOtp({});
      // 503 INFOBIP_CONFIG proves the request reached the handler.
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, "INFOBIP_CONFIG");
    } finally {
      setPublicTestingMode(false);
    }
  });
});

describe("isAllowedCallerOrigin", () => {
  const cases: [unknown, boolean][] = [
    ["https://housika.co.ke", true],
    ["https://admin.housika.co.ke/inbox", true],
    ["http://housika.co.ke", true],
    ["https://HOUSIKA.CO.KE", true],
    ["https://housika.co.ke.", true],
    ["https://evil.com", false],
    ["https://housika.co.ke.evil.com", false],
    ["https://user@housika.co.ke", false],
    ["ftp://housika.co.ke", false],
    ["not-a-url", false],
    ["", false],
    [null, false],
    [undefined, false],
  ];
  for (const [input, expected] of cases) {
    it(`judges ${JSON.stringify(input)} as ${expected}`, () => {
      assert.equal(isAllowedCallerOrigin(input), expected);
    });
  }
});
