// Hono app: send-only WhatsApp gateway for housika-app and housika-admin.
//
// Public:  GET /health, GET /
// Guarded: GET /v1/diagnostics, POST /v1/whatsapp/* (housika.co.ke origin
// only; Bearer auth in src/auth.ts is dormant — add `serviceAuth` back to
// the routes below to re-enable it)

import { Hono } from "hono";
import type { Context } from "hono";
import type { ZodError } from "zod";
import { domainGuard } from "./domain.js";
import { getInfobipDiagnostics } from "./infobip-config.js";
import type { SendErrorCode, SendFailure, SendResult } from "./infobip-client.js";
import { sendTemplate, sendText } from "./infobip-send.js";
import { maskRecipient } from "./phone.js";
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
import { sendBookingApproved, sendBookingRequest, sendCreateTenant, sendListingSuccess, sendOtp } from "./templates.js";

type SendHandler = (body: unknown) => Promise<SendResult>;

const SEND_ROUTES: { path: string; event: string; handler: SendHandler }[] = [
  {
    path: "/v1/whatsapp/template",
    event: "template",
    handler: async (body) => {
      const parsed = templateRequestSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendTemplate(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/text",
    event: "text",
    handler: async (body) => {
      const parsed = textRequestSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendText(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/otp",
    event: "otp",
    handler: async (body) => {
      const parsed = otpRequestSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendOtp(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/booking-request",
    event: "booking-request",
    handler: async (body) => {
      const parsed = bookingRequestSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendBookingRequest(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/booking-approved",
    event: "booking-approved",
    handler: async (body) => {
      const parsed = bookingApprovedSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendBookingApproved(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/listing-success",
    event: "listing-success",
    handler: async (body) => {
      const parsed = listingSuccessSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendListingSuccess(parsed.data);
    },
  },
  {
    path: "/v1/whatsapp/tenant-created",
    event: "tenant-created",
    handler: async (body) => {
      const parsed = createTenantSchema.safeParse(body);
      if (!parsed.success) return zodFailure(parsed.error);
      return sendCreateTenant(parsed.data);
    },
  },
];

function zodFailure(error: ZodError): SendFailure {
  return {
    ok: false,
    error: formatZodError(error),
    code: "VALIDATION_ERROR",
    windowExpired: false,
  };
}

const STATUS_BY_CODE: Record<SendErrorCode, 400 | 409 | 422 | 502 | 503> = {
  VALIDATION_ERROR: 400,
  INVALID_RECIPIENT: 422,
  INFOBIP_CONFIG: 503,
  INFOBIP_AUTH: 502,
  WHATSAPP_WINDOW_EXPIRED: 409,
  INFOBIP_ERROR: 502,
};

function sendResponse(c: Context, event: string, result: SendResult): Response {
  if (result.ok) {
    console.log(
      JSON.stringify({
        event: `whatsapp:${event}`,
        ok: true,
        to: maskRecipient(result.to),
        httpStatus: result.httpStatus,
        ...(result.language ? { language: result.language } : {}),
      })
    );
    return c.json(
      {
        success: true,
        messageId: result.messageId ?? null,
        status: result.status,
        to: result.to,
        ...(result.language ? { language: result.language } : {}),
      },
      200
    );
  }
  console.error(
    JSON.stringify({
      event: `whatsapp:${event}`,
      ok: false,
      code: result.code,
      error: result.error,
      ...(result.to ? { to: maskRecipient(result.to) } : {}),
      ...(result.httpStatus ? { httpStatus: result.httpStatus } : {}),
    })
  );
  return c.json(
    {
      success: false,
      error: result.error,
      code: result.code,
      httpStatus: result.httpStatus ?? null,
      windowExpired: result.windowExpired,
      ...(result.to ? { to: result.to } : {}),
      ...(result.language ? { language: result.language } : {}),
      ...(result.infobipResponse !== undefined ? { infobipResponse: result.infobipResponse } : {}),
    },
    STATUS_BY_CODE[result.code]
  );
}

export function createApp(): Hono {
  const app = new Hono();

  app.get("/", (c) =>
    c.json({
      ok: true,
      service: "housika-whatsapp",
      sends: SEND_ROUTES.map((route) => route.path),
    })
  );

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/v1/diagnostics", domainGuard, (c) => {
    const diagnostics = getInfobipDiagnostics();
    return c.json({ success: true, diagnostics }, diagnostics.configured ? 200 : 503);
  });

  for (const route of SEND_ROUTES) {
    app.post(route.path, domainGuard, async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (body === undefined) {
        return sendResponse(c, route.event, {
          ok: false,
          error: "Request body must be JSON",
          code: "VALIDATION_ERROR",
          windowExpired: false,
        });
      }
      return sendResponse(c, route.event, await route.handler(body));
    });
  }

  app.notFound((c) =>
    c.json({ success: false, error: `Unknown route: ${c.req.method} ${c.req.path}`, code: "NOT_FOUND" }, 404)
  );

  app.onError((error, c) => {
    console.error("[housika-whatsapp:unhandled]", error instanceof Error ? error.message : String(error));
    return c.json({ success: false, error: "Internal service error", code: "INTERNAL_ERROR" }, 500);
  });

  return app;
}
