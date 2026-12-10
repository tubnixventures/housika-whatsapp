/**
 * Drop-in client for the housika-whatsapp Cloud Run service.
 *
 * Copy this file into housika-app (server/src/helpers/whatsapp-service.ts)
 * and housika-admin (server/utils/whatsappService.ts), then:
 *
 *   housika-app: replace the bodies of `sendWhatsAppTemplate`,
 *   `sendOtpWhatsApp` and `sendBookingApprovedWhatsApp` in
 *   server/src/helpers/whatsapp.ts with calls below. The service accepts the
 *   same `to` formats, so keep passing raw stored numbers.
 *
 *   housika-admin: replace `sendWhatsAppTemplate`, `sendWhatsAppText`,
 *   `sendBookingRequestWhatsApp`, `sendBookingApprovedWhatsApp`,
 *   `sendListingSuccessWhatsApp` and `sendOtpWhatsApp` in
 *   server/utils/whatsapp.ts. Keep the inbox/webhook code untouched — this
 *   service is send-only; Infobip deliveries and DLRs still hit the workers.
 *
 * Required worker env (wrangler vars/secrets):
 *   WHATSAPP_SERVICE_URL  e.g. https://housika-whatsapp-xxx.run.app
 *   WHATSAPP_SERVICE_KEY  the Bearer token hardcoded in the service's src/config.ts
 *
 * Zero dependencies; works in Workers and Node.
 */

export interface WhatsAppServiceConfig {
  baseUrl: string;
  apiKey: string;
  /** Per-request timeout in ms. Defaults to 20000. */
  timeoutMs?: number;
  /**
   * Origin asserted on every call. The service only accepts housika.co.ke
   * (and subdomains). Defaults to https://housika.co.ke.
   */
  origin?: string;
  /** Override for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export type WhatsAppServiceCode =
  | "VALIDATION_ERROR"
  | "INVALID_RECIPIENT"
  | "INFOBIP_CONFIG"
  | "INFOBIP_AUTH"
  | "WHATSAPP_WINDOW_EXPIRED"
  | "INFOBIP_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN_ORIGIN"
  | "SERVICE_UNREACHABLE";

export interface WhatsAppServiceSuccess {
  success: true;
  messageId: string | null;
  status: string;
  to: string;
  language?: string;
}

export interface WhatsAppServiceFailure {
  success: false;
  error: string;
  code: WhatsAppServiceCode;
  httpStatus?: number | null;
  windowExpired?: boolean;
}

export type WhatsAppServiceResult = WhatsAppServiceSuccess | WhatsAppServiceFailure;

export interface TemplateButton {
  type: "URL" | "QUICK_REPLY" | "COPY_CODE" | "PHONE_NUMBER";
  parameter: string;
}

const failure = (error: string, code: WhatsAppServiceCode): WhatsAppServiceFailure => ({
  success: false,
  error,
  code,
});

async function post(
  config: WhatsAppServiceConfig,
  path: string,
  body: Record<string, unknown>
): Promise<WhatsAppServiceResult> {
  const base = config.baseUrl.replace(/\/+$/, "");
  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? 20000;
  let res: Response;
  try {
    res = await fetchFn(`${base}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Origin: config.origin ?? "https://housika.co.ke",
      },
      body: JSON.stringify(body),
      ...(typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
        ? { signal: AbortSignal.timeout(timeoutMs) }
        : {}),
    });
  } catch (error) {
    return failure(
      error instanceof Error ? `WhatsApp service unreachable: ${error.message}` : "WhatsApp service unreachable",
      "SERVICE_UNREACHABLE"
    );
  }
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && payload?.success === true) {
    return {
      success: true,
      messageId: typeof payload.messageId === "string" ? payload.messageId : null,
      status: typeof payload.status === "string" ? payload.status : "Accepted",
      to: typeof payload.to === "string" ? payload.to : "",
      ...(typeof payload.language === "string" ? { language: payload.language } : {}),
    };
  }
  return {
    success: false,
    error:
      typeof payload?.error === "string" && payload.error
        ? payload.error
        : `WhatsApp service request failed (HTTP ${res.status})`,
    code: (typeof payload?.code === "string" ? payload.code : "INFOBIP_ERROR") as WhatsAppServiceCode,
    httpStatus: res.status,
    windowExpired: payload?.code === "WHATSAPP_WINDOW_EXPIRED" || payload?.windowExpired === true,
  };
}

/** Generic template send (any approved Meta template). */
export const sendTemplateViaService = (
  config: WhatsAppServiceConfig,
  input: {
    to: string;
    templateName: string;
    placeholders?: string[];
    buttons?: TemplateButton[];
    language?: string;
    callbackData?: string;
  }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/template", { ...input });

/** Session text (only delivers inside the 24h customer-service window). */
export const sendTextViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; text: string; replyToMessageId?: string; callbackData?: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/text", { ...input });

/** OTP via `otptemplate` with copy-code button (body-only fallback). */
export const sendOtpViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; otp: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/otp", { ...input });

/** Landlord booking request with approve/reject quick replies. */
export const sendBookingRequestViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; landlordName: string; propertyName: string; unitNumber: string; bookingRef: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/booking-request", { ...input });

/** Tenant booking-approved notice. */
export const sendBookingApprovedViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; tenantName: string; propertyName: string; unitNumber: string; landlordContact: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/booking-approved", { ...input });

/** Landlord listing-activated notice. */
export const sendListingSuccessViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; landlordName: string; propertyName: string; location: string; unitsCount: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/listing-success", { ...input });

/** Tenant account-created notice (createtenant: tenant, landlord, property, unit). */
export const sendTenantCreatedViaService = (
  config: WhatsAppServiceConfig,
  input: { to: string; tenantName: string; landlordName: string; propertyName: string; unitNumber: string }
): Promise<WhatsAppServiceResult> => post(config, "/v1/whatsapp/tenant-created", { ...input });

