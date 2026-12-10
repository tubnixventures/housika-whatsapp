// Non-secret service configuration is kept here. Provider and worker-service
// credentials are supplied through Cloud Run secrets.
// Values below mirror housika-admin/wrangler.jsonc. To change any of them,
// edit this file and redeploy.

import { cleanEnvValue } from "./env.js";

/** Personalized Infobip account host (https:// is added automatically). */
export const INFOBIP_BASE_URL = "m9xx4w.api.infobip.com";

/** WhatsApp sender number. */
export const INFOBIP_WHATSAPP_SENDER = "254141380666";

/** Default template language. */
export const INFOBIP_WHATSAPP_LANGUAGE = "en_GB";

/**
 * Only these domains (plus their subdomains) may call the /v1 API.
 * Enforced on the `Origin`/`Referer` header by src/domain.ts.
 */
export const ALLOWED_CALLER_DOMAINS: string[] = ["housika.co.ke"];

/** Origin the workers assert on every service call. */
export const CALLER_ORIGIN = "https://housika.co.ke";

/**
 * PUBLIC TESTING MODE: when true, the housika.co.ke domain guard is
 * bypassed and every request is accepted. Keep false unless debugging.
 */
let publicTestingMode = false;

export function isPublicTestingMode(): boolean {
  return publicTestingMode;
}

/** Testing hook only: lets the suite verify both guarded and open behavior. */
export function setPublicTestingMode(value: boolean): void {
  publicTestingMode = value;
}

/** Infobip provider credential, configured as a Cloud Run secret. */
export function getInfobipApiKey(): string {
  return cleanEnvValue(process.env.INFOBIP_API_KEY);
}
