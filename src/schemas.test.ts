import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bookingApprovedSchema,
  bookingRequestSchema,
  createTenantSchema,
  formatZodError,
  listingSuccessSchema,
  otpRequestSchema,
  templateRequestSchema,
  textRequestSchema,
} from "./schemas.js";

describe("templateRequestSchema", () => {
  it("accepts a full template request", () => {
    const parsed = templateRequestSchema.safeParse({
      to: "0712345678",
      templateName: "otptemplate",
      placeholders: ["123456"],
      buttons: [{ type: "COPY_CODE", parameter: "123456" }],
      language: "en_GB",
      callbackData: "ref-1",
    });
    assert.equal(parsed.success, true);
  });

  it("accepts all documented button types", () => {
    for (const type of ["URL", "QUICK_REPLY", "COPY_CODE", "PHONE_NUMBER"]) {
      const parsed = templateRequestSchema.safeParse({
        to: "0712345678",
        templateName: "x",
        placeholders: [],
        buttons: [{ type, parameter: "p" }],
      });
      assert.equal(parsed.success, true);
    }
  });

  it("defaults placeholders and rejects unknown keys and bad buttons", () => {
    const minimal = templateRequestSchema.safeParse({ to: "0712345678", templateName: "x" });
    assert.equal(minimal.success, true);
    if (minimal.success) assert.deepEqual(minimal.data.placeholders, []);
    assert.equal(templateRequestSchema.safeParse({ to: "x", templateName: "x", extra: 1 }).success, false);
    assert.equal(
      templateRequestSchema.safeParse({
        to: "x",
        templateName: "x",
        placeholders: [],
        buttons: [{ type: "NOPE", parameter: "x" }],
      }).success,
      false
    );
    assert.equal(
      templateRequestSchema.safeParse({ to: "x", templateName: "x", placeholders: [], language: "xx!" }).success,
      false
    );
  });
});

describe("textRequestSchema", () => {
  it("enforces 1..4096 characters", () => {
    assert.equal(textRequestSchema.safeParse({ to: "x", text: "hi" }).success, true);
    assert.equal(textRequestSchema.safeParse({ to: "x", text: "  " }).success, false);
    assert.equal(textRequestSchema.safeParse({ to: "x", text: "a".repeat(4097) }).success, false);
  });
});

describe("named template schemas", () => {
  it("accepts OTP, booking and listing payloads", () => {
    assert.equal(otpRequestSchema.safeParse({ to: "x", otp: "123456" }).success, true);
    assert.equal(
      bookingRequestSchema.safeParse({
        to: "x",
        landlordName: "Ann",
        propertyName: "Sunset",
        unitNumber: "B2",
        bookingRef: "b_1",
      }).success,
      true
    );
    assert.equal(
      bookingApprovedSchema.safeParse({
        to: "x",
        tenantName: "Bob",
        propertyName: "Sunset",
        unitNumber: "B2",
        landlordContact: "0712345678",
      }).success,
      true
    );
    assert.equal(
      listingSuccessSchema.safeParse({
        to: "x",
        landlordName: "Ann",
        propertyName: "Sunset",
        location: "Kilimani",
        unitsCount: "3",
      }).success,
      true
    );
    assert.equal(
      createTenantSchema.safeParse({
        to: "x",
        tenantName: "Jane",
        landlordName: "Ann",
        propertyName: "Sunset",
        unitNumber: "B2",
      }).success,
      true
    );
    assert.equal(
      createTenantSchema.safeParse({ to: "x", tenantName: "", landlordName: "A", propertyName: "P", unitNumber: "U" })
        .success,
      false
    );
  });

  it("rejects blanks", () => {
    assert.equal(otpRequestSchema.safeParse({ to: "x", otp: " " }).success, false);
    assert.equal(
      bookingRequestSchema.safeParse({ to: "x", landlordName: "", propertyName: "p", unitNumber: "u", bookingRef: "r" })
        .success,
      false
    );
  });
});

describe("formatZodError", () => {
  it("flattens issues into one line", () => {
    const parsed = otpRequestSchema.safeParse({ to: "x" });
    assert.equal(parsed.success, false);
    if (!parsed.success) {
      assert.ok(formatZodError(parsed.error).includes("otp"));
    }
  });
});
