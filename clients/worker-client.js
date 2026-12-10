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
 *   WHATSAPP_SERVICE_KEY  one entry of the service's SERVICE_API_KEYS
 *
 * Zero dependencies; works in Workers and Node.
 */
const failure = (error, code) => ({
    success: false,
    error,
    code,
});
async function post(config, path, body) {
    const base = config.baseUrl.replace(/\/+$/, "");
    const fetchFn = config.fetchImpl ?? fetch;
    const timeoutMs = config.timeoutMs ?? 20000;
    let res;
    try {
        res = await fetchFn(`${base}${path}`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${config.apiKey}`,
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify(body),
            ...(typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
                ? { signal: AbortSignal.timeout(timeoutMs) }
                : {}),
        });
    }
    catch (error) {
        return failure(error instanceof Error ? `WhatsApp service unreachable: ${error.message}` : "WhatsApp service unreachable", "SERVICE_UNREACHABLE");
    }
    const payload = (await res.json().catch(() => null));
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
        error: typeof payload?.error === "string" && payload.error
            ? payload.error
            : `WhatsApp service request failed (HTTP ${res.status})`,
        code: (typeof payload?.code === "string" ? payload.code : "INFOBIP_ERROR"),
        httpStatus: res.status,
        windowExpired: payload?.code === "WHATSAPP_WINDOW_EXPIRED" || payload?.windowExpired === true,
    };
}
/** Generic template send (any approved Meta template). */
export const sendTemplateViaService = (config, input) => post(config, "/v1/whatsapp/template", { ...input });
/** Session text (only delivers inside the 24h customer-service window). */
export const sendTextViaService = (config, input) => post(config, "/v1/whatsapp/text", { ...input });
/** OTP via `otptemplate` with copy-code button (body-only fallback). */
export const sendOtpViaService = (config, input) => post(config, "/v1/whatsapp/otp", { ...input });
/** Landlord booking request with approve/reject quick replies. */
export const sendBookingRequestViaService = (config, input) => post(config, "/v1/whatsapp/booking-request", { ...input });
/** Tenant booking-approved notice. */
export const sendBookingApprovedViaService = (config, input) => post(config, "/v1/whatsapp/booking-approved", { ...input });
/** Landlord listing-activated notice. */
export const sendListingSuccessViaService = (config, input) => post(config, "/v1/whatsapp/listing-success", { ...input });
/** Tenant account-created notice (createtenant: tenant, landlord, property, unit). */
export const sendTenantCreatedViaService = (config, input) => post(config, "/v1/whatsapp/tenant-created", { ...input });
