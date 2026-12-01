import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeInfobipEnv,
  getInfobipDiagnostics,
} from "./infobip-config.js";
import { isWindowExpiredText, parseInfobipError } from "./infobip-client.js";

describe("analyzeInfobipEnv", () => {
  it("reports missing config", () => {
    const info = analyzeInfobipEnv({ baseUrl: "", sender: "", apiKey: "", language: "" });
    assert.deepEqual(info.missingConfig, ["INFOBIP_API_KEY", "INFOBIP_BASE_URL", "INFOBIP_WHATSAPP_SENDER"]);
    assert.ok(info.hint?.includes("INFOBIP_API_KEY"));
  });

  it("accepts a full config and defaults the language", () => {
    const info = analyzeInfobipEnv({
      baseUrl: "https://abc123.api.infobip.com",
      sender: "254700000000",
      apiKey: "secret-key-value-1234",
      language: "",
    });
    assert.deepEqual(info.missingConfig, []);
    assert.equal(info.base, "https://abc123.api.infobip.com");
    assert.equal(info.language, "en_GB");
    assert.equal(info.isGenericBaseUrl, false);
  });

  it("flags the generic base URL", () => {
    const info = analyzeInfobipEnv({
      baseUrl: "https://api.infobip.com",
      sender: "254700000000",
      apiKey: "secret-key-value-1234",
      language: "",
    });
    assert.equal(info.isGenericBaseUrl, true);
    assert.ok(info.hint?.includes("personalized base URL"));
  });

  it("strips App/Bearer prefixes and quotes from the key", () => {
    const app = analyzeInfobipEnv({ baseUrl: "", sender: "", apiKey: "App my-key", language: "" });
    assert.equal(app.apiKey, "my-key");
    assert.equal(app.keyDebug.hadAppPrefix, true);
    const bearer = analyzeInfobipEnv({ baseUrl: "", sender: "", apiKey: "Bearer my-key", language: "" });
    assert.equal(bearer.apiKey, "my-key");
    assert.equal(bearer.keyDebug.hadBearerPrefix, true);
    const quoted = analyzeInfobipEnv({ baseUrl: "", sender: "", apiKey: '"my-key"', language: "" });
    assert.equal(quoted.apiKey, "my-key");
    assert.equal(quoted.keyDebug.hadQuotes, true);
  });

  it("rejects non-https base URLs", () => {
    const info = analyzeInfobipEnv({ baseUrl: "http://abc.api.infobip.com", sender: "", apiKey: "", language: "" });
    assert.ok(info.missingConfig.includes("INFOBIP_BASE_URL"));
  });
});

describe("getInfobipDiagnostics", () => {
  it("masks the key and sender", () => {
    const diagnostics = getInfobipDiagnostics({
      baseUrl: "https://abc123.api.infobip.com/",
      sender: "+254700000000",
      apiKey: "secret-key-value-1234",
      language: "",
    });
    assert.equal(diagnostics.configured, true);
    assert.equal(diagnostics.baseUrl, "https://abc123.api.infobip.com");
    assert.equal(diagnostics.sender, "254700000000");
    assert.ok(!diagnostics.apiKey.preview.includes("secret-key-value-1234"));
    assert.equal(diagnostics.apiKey.authHeaderFormat, "Authorization: App <trimmed-INFOBIP_API_KEY>");
  });
});

describe("parseInfobipError", () => {
  it("parses the legacy serviceException model", () => {
    const error = parseInfobipError(
      { requestError: { serviceException: { messageId: "BAD", text: "Bad request", validationErrors: { to: ["bad"] } } } },
      400
    );
    assert.ok(error.includes("Bad request"));
    assert.ok(error.includes("to: bad"));
  });

  it("parses the unified error model", () => {
    const error = parseInfobipError(
      {
        errorCode: "131047",
        description: "Re-engagement message",
        violations: [{ property: "to", violation: "window closed" }],
      },
      400
    );
    assert.ok(error.includes("Re-engagement message"));
    assert.ok(error.includes("to: window closed"));
  });

  it("falls back to raw text and status", () => {
    assert.equal(parseInfobipError(null, 500, "boom"), "Infobip HTTP 500: boom");
    assert.equal(parseInfobipError(null, 500), "Infobip request failed (HTTP 500)");
  });
});

describe("isWindowExpiredText", () => {
  it("detects 24h-window failures", () => {
    assert.equal(isWindowExpiredText("131047 re-engagement required"), true);
    assert.equal(isWindowExpiredText("outside the 24-hour window"), true);
    assert.equal(isWindowExpiredText("Invalid login details"), false);
  });
});
