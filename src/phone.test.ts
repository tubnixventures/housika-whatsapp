import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatPhoneInfobip,
  isWhatsAppBsuid,
  maskRecipient,
  normalizePhone,
  resolveWhatsAppRecipient,
  toInfobipPhone,
} from "./phone.js";

describe("normalizePhone", () => {
  const cases: [unknown, string | null][] = [
    ["0712345678", "+254712345678"],
    ["0112345678", "+254112345678"],
    ["712345678", "+254712345678"],
    ["123456789", "+254123456789"],
    ["+254712345678", "+254712345678"],
    ["254712345678", "+254712345678"],
    ["+2540712345678", "+254712345678"],
    ["2540712345678", "+254712345678"],
    ["whatsapp:+254712345678", "+254712345678"],
    ["0712 345 678", "+254712345678"],
    ["(0712) 345-678", "+254712345678"],
    ["+14155552671", "+14155552671"],
    ["00447535123456", "+447535123456"],
    ["447535123456", "+447535123456"],
    ["", null],
    ["   ", null],
    ["abc", null],
    ["123", null],
    ["07123", null],
    [null, null],
    [undefined, null],
    [712345678, null], // numbers are rejected; callers pass strings
  ];
  for (const [input, expected] of cases) {
    it(`normalizes ${JSON.stringify(input)} to ${JSON.stringify(expected)}`, () => {
      assert.equal(normalizePhone(input), expected);
    });
  }
});

describe("formatPhoneInfobip", () => {
  it("returns digits-only international format", () => {
    assert.equal(formatPhoneInfobip("0712345678"), "254712345678");
    assert.equal(formatPhoneInfobip("+14155552671"), "14155552671");
    assert.equal(formatPhoneInfobip("nope"), null);
  });
});

describe("BSUID recipients", () => {
  it("detects BSUIDs", () => {
    assert.equal(isWhatsAppBsuid("KE.254712345678"), true);
    assert.equal(isWhatsAppBsuid("0712345678"), false);
  });
  it("resolves BSUIDs as-is but rejects them from toInfobipPhone", () => {
    assert.equal(resolveWhatsAppRecipient("KE.254712345678"), "KE.254712345678");
    assert.equal(toInfobipPhone("KE.254712345678"), false);
    assert.equal(resolveWhatsAppRecipient("0712345678"), "254712345678");
    assert.equal(resolveWhatsAppRecipient("bogus"), false);
  });
});

describe("maskRecipient", () => {
  it("masks phones and BSUIDs for logs", () => {
    assert.equal(maskRecipient("254712345678"), "254712***78");
    assert.equal(maskRecipient("KE.254712345678"), "KE.254***");
    assert.equal(maskRecipient("123"), "***");
  });
});
