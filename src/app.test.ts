import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./app.js";
import { getServiceApiKeys, setPublicTestingMode } from "./config.js";
import { isAllowedCallerOrigin } from "./domain.js";

// Keep Infobip unconfigured so guard-pass cases stop at INFOBIP_CONFIG
// without touching the network. node --test isolates files per process.
delete process.env.INFOBIP_API_KEY;
process.env.WHATSAPP_SERVICE_API_KEY = "test-whatsapp-service-token-for-media";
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

  it("does not require the service token for guarded send routes", async () => {
    const res = await postOtp({ token: "wrong-key-0123456789", origin: "https://housika.co.ke" });
    assert.equal(res.status, 503);
  });
});

describe("protected media proxy", () => {
  const mediaUrl = "https://m9xx4w.api.infobip.com/whatsapp/1/media/test-id";
  const postMedia = (input: { token?: string; origin?: string; url?: string }) =>
    app.request("/v1/whatsapp/media", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(input.token ? { authorization: `Bearer ${input.token}` } : {}),
        ...(input.origin ? { origin: input.origin } : {}),
      },
      body: JSON.stringify({ url: input.url ?? mediaUrl }),
    });

  it("requires the shared service token", async () => {
    const missing = await postMedia({ origin: "https://admin.housika.co.ke" });
    assert.equal(missing.status, 401);
    const invalid = await postMedia({ origin: "https://admin.housika.co.ke", token: "wrong-token" });
    assert.equal(invalid.status, 401);
  });

  it("requires the approved Housika origin", async () => {
    const res = await postMedia({ origin: "https://evil.example", token: KEY });
    assert.equal(res.status, 403);
  });

  it("rejects URLs outside the configured provider before fetching", async () => {
    const originalApiKey = process.env.INFOBIP_API_KEY;
    process.env.INFOBIP_API_KEY = "test-infobip-api-key";
    try {
      const res = await postMedia({
        origin: "https://admin.housika.co.ke",
        token: KEY,
        url: "https://evil.example/whatsapp/media/test-id",
      });
      assert.equal(res.status, 400);
    } finally {
      if (originalApiKey === undefined) delete process.env.INFOBIP_API_KEY;
      else process.env.INFOBIP_API_KEY = originalApiKey;
    }
  });

  it("downloads bounded media from the configured provider", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiKey = process.env.INFOBIP_API_KEY;
    let requestedUrl = "";
    let authorization = "";
    process.env.INFOBIP_API_KEY = "test-infobip-api-key";
    globalThis.fetch = async (input, init) => {
      requestedUrl = String(input);
      authorization = new Headers(init?.headers).get("authorization") ?? "";
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/png" },
      });
    };
    try {
      const res = await postMedia({ origin: "https://admin.housika.co.ke", token: KEY });
      assert.equal(res.status, 200);
      assert.equal(requestedUrl, mediaUrl);
      assert.equal(authorization, "App test-infobip-api-key");
      assert.equal(res.headers.get("content-type"), "image/png");
      assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3]);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.INFOBIP_API_KEY;
      else process.env.INFOBIP_API_KEY = originalApiKey;
    }
  });

  it("rejects media larger than 25 MB before buffering it", async () => {
    const originalFetch = globalThis.fetch;
    const originalApiKey = process.env.INFOBIP_API_KEY;
    process.env.INFOBIP_API_KEY = "test-infobip-api-key";
    globalThis.fetch = async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        headers: {
          "content-length": String(25 * 1024 * 1024 + 1),
          "content-type": "image/png",
        },
      });
    try {
      const res = await postMedia({ origin: "https://admin.housika.co.ke", token: KEY });
      assert.equal(res.status, 413);
      assert.equal(((await res.json()) as { code: string }).code, "MEDIA_DOWNLOAD_FAILED");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.INFOBIP_API_KEY;
      else process.env.INFOBIP_API_KEY = originalApiKey;
    }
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
