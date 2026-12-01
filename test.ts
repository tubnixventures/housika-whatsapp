/**
 * Live test for the housika-whatsapp Cloud Run service.
 * ZERO imports - runs with plain `node test.ts` on Node 22.6+.
 *
 * Usage:
 *   node test.ts           health + diagnostics + OTP template send (works anytime)
 *   node test.ts text      templateless text send (needs an open 24h window:
 *                          from 254745910909 WhatsApp "hi" to 254141380666 first)
 *   node test.ts approved  booking-approved template send
 *   node test.ts request   landlord booking-request with approve/reject buttons
 *
 * Sends the Bearer token + Origin on every call, so it works whether or
 * not publicTestingMode is on in the deployed revision.
 */

const SERVICE_URL = "https://housika-whatsapp-342190599583.africa-south1.run.app";
const SERVICE_KEY = "c282d4154a3d261fab2658f9584e8a53e12c34c236dd7e09ac9153052721ba8c";
const TO = "254745910909";

export {};

const kind = (process.argv[2] || "otp").toLowerCase();

async function call(method: string, path: string, body?: unknown): Promise<void> {
  const res = await fetch(`${SERVICE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${SERVICE_KEY}`,
      Origin: "https://housika.co.ke",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text().catch(() => "");
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  console.log(`--- ${method} ${path} -> HTTP ${res.status} ---`);
  console.log(JSON.stringify(payload ?? { rawBody: text }, null, 2));
}

console.log(`=== housika-whatsapp live test @ ${SERVICE_URL} ===`);
await call("GET", "/health");
await call("GET", "/v1/diagnostics");

if (kind === "text") {
  await call("POST", "/v1/whatsapp/text", {
    to: TO,
    text: `Housika Cloud Run test ${new Date().toISOString()} - templateless text, please ignore.`,
  });
} else if (kind === "approved") {
  await call("POST", "/v1/whatsapp/booking-approved", {
    to: TO,
    tenantName: "Test Tenant",
    propertyName: "Test Property",
    unitNumber: "T1",
    landlordContact: "0712345678",
  });
} else if (kind === "request") {
  await call("POST", "/v1/whatsapp/booking-request", {
    to: TO,
    landlordName: "Test Landlord",
    propertyName: "Test Property",
    unitNumber: "T1",
    bookingRef: "test-ref-001",
  });
} else {
  await call("POST", "/v1/whatsapp/otp", { to: TO, otp: "123456" });
}

console.log("=== done ===");
