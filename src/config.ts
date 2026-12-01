// Hardcoded service configuration.
//
// Everything except the Infobip API key is baked in here so the Cloud Run
// service needs exactly one environment variable: INFOBIP_API_KEY.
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
 * PUBLIC TESTING MODE: when true, the Bearer-token check and the
 * housika.co.ke domain guard are bypassed and every request is accepted.
 * Set this to false before production use.
 */
let publicTestingMode = true;

export function isPublicTestingMode(): boolean {
  return publicTestingMode;
}

/** Testing hook only: lets the suite verify both guarded and open behavior. */
export function setPublicTestingMode(value: boolean): void {
  publicTestingMode = value;
}

/**
 * Bearer tokens accepted from housika-app and housika-admin.
 * Add a second entry during rotation, redeploy, move the workers over,
 * then remove the old entry and redeploy again.
 */
const SERVICE_API_KEYS: string[] = [
  "c282d4154a3d261fab2658f9584e8a53e12c34c236dd7e09ac9153052721ba8c",
];

export function getServiceApiKeys(): string[] {
  if (SERVICE_API_KEYS.length === 0) {
    throw new Error("SERVICE_API_KEYS in src/config.ts is empty.");
  }
  if (SERVICE_API_KEYS.some((key) => key.length < 16)) {
    throw new Error("Every SERVICE_API_KEYS entry in src/config.ts must be at least 16 characters long.");
  }
  if (new Set(SERVICE_API_KEYS).size !== SERVICE_API_KEYS.length) {
    throw new Error("SERVICE_API_KEYS in src/config.ts contains duplicate entries.");
  }
  return [...SERVICE_API_KEYS];
}

/**
 * The ONLY environment variable this service needs.
 * Set it in Cloud Run (as a secret); empty string when unset so that
 * /v1/diagnostics can report it as JSON instead of crashing the process.
 */
export function getInfobipApiKey(): string {
  return cleanEnvValue(process.env.INFOBIP_API_KEY);
}
