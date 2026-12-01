// Infobip configuration analysis and diagnostics.
//
// Ported from housika-admin/server/utils/whatsapp.ts: same base-URL checks,
// API-key forensics, and masked diagnostics, so the Cloud Run service fails
// with the same actionable hints the workers produced.

import { createHash } from "node:crypto";
import {
  INFOBIP_BASE_URL,
  INFOBIP_WHATSAPP_LANGUAGE,
  INFOBIP_WHATSAPP_SENDER,
  getInfobipApiKey,
} from "./config.js";
import { cleanEnvValue } from "./env.js";
import { toInfobipPhone } from "./phone.js";

export const DEFAULT_WHATSAPP_LANGUAGE = "en_GB";
export const TEMPLATE_ENDPOINT = "/whatsapp/1/message/template";
export const TEXT_ENDPOINT = "/whatsapp/1/message/text";

export interface RawInfobipEnv {
  baseUrl: unknown;
  sender: unknown;
  apiKey: unknown;
  language: unknown;
}

export function readInfobipEnv(): RawInfobipEnv {
  return {
    baseUrl: INFOBIP_BASE_URL,
    sender: INFOBIP_WHATSAPP_SENDER,
    apiKey: getInfobipApiKey(),
    language: INFOBIP_WHATSAPP_LANGUAGE,
  };
}

export function getInfobipBaseUrl(raw: unknown): string | false {
  const cleaned = cleanEnvValue(raw).replace(/\/+$/, "");
  if (!cleaned) return false;
  try {
    const normalized = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const url = new URL(normalized);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) {
      return false;
    }
    return url.origin;
  } catch {
    return false;
  }
}

function maskApiKey(key: string): string {
  if (!key) return "(missing)";
  if (key.length <= 8) return `${"*".repeat(key.length)} (len ${key.length})`;
  return `${key.slice(0, 4)}...${key.slice(-4)} (len ${key.length})`;
}

function keySha256Prefix(key: string): string | undefined {
  if (!key) return undefined;
  try {
    return createHash("sha256").update(key, "utf8").digest("hex").slice(0, 12);
  } catch {
    return undefined;
  }
}

export interface InfobipKeyDebug {
  configured: boolean;
  preview: string;
  length: number;
  rawLength: number;
  sha256Prefix?: string;
  hadAppPrefix: boolean;
  hadBearerPrefix: boolean;
  hadQuotes: boolean;
  hasWhitespace: boolean;
  hasNonAsciiOrControl: boolean;
  matchesInfobipFormat: boolean;
  authScheme: "App";
  authHeaderFormat: string;
  authHeaderPreview: string;
}

export interface InfobipDiagnostics {
  configured: boolean;
  missingConfig: string[];
  baseUrl: string | null;
  baseUrlRaw: string | null;
  isGenericBaseUrl: boolean;
  sender: string | null;
  senderRaw: string | null;
  language: string;
  endpoint: string | null;
  apiKey: InfobipKeyDebug;
  hint: string | null;
}

const INFOBIP_API_KEY_PATTERN =
  /^[0-9a-f]{32}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AnalyzedInfobipEnv {
  base: string | false;
  baseUrlRaw: string | null;
  sender: string | false;
  senderRaw: string | null;
  apiKey: string;
  language: string;
  missingConfig: string[];
  isGenericBaseUrl: boolean;
  keyDebug: InfobipKeyDebug;
  endpoint: string | null;
  hint: string | null;
}

export function analyzeInfobipEnv(raw: RawInfobipEnv): AnalyzedInfobipEnv {
  const baseUrlRaw = cleanEnvValue(raw.baseUrl) || null;
  const senderRaw = cleanEnvValue(raw.sender) || null;
  const base = getInfobipBaseUrl(raw.baseUrl);
  const sender = toInfobipPhone(senderRaw);

  const rawUntrimmedKey = typeof raw.apiKey === "string" ? raw.apiKey : "";
  const trimmedOuter = rawUntrimmedKey.trim();
  const hadQuotes =
    trimmedOuter.length >= 2 &&
    ((trimmedOuter.startsWith('"') && trimmedOuter.endsWith('"')) ||
      (trimmedOuter.startsWith("'") && trimmedOuter.endsWith("'")));
  let cleanedKey = cleanEnvValue(rawUntrimmedKey);
  if (/^Authorization\s*:\s*/i.test(cleanedKey)) {
    cleanedKey = cleanedKey.replace(/^Authorization\s*:\s*/i, "").trim();
  }
  const hadAppPrefix = /^App\s+/i.test(cleanedKey);
  const hadBearerPrefix = /^(?:Bearer|ApiKey)\s+/i.test(cleanedKey);
  const apiKey = hadAppPrefix
    ? cleanedKey.replace(/^App\s+/i, "").trim()
    : hadBearerPrefix
      ? cleanedKey.replace(/^(?:Bearer|ApiKey)\s+/i, "").trim()
      : cleanedKey.trim();
  const hasWhitespace = /\s/.test(apiKey);
  const hasNonAsciiOrControl = apiKey.length > 0 && /[^\x21-\x7e]/.test(apiKey);
  const matchesInfobipFormat = INFOBIP_API_KEY_PATTERN.test(apiKey);
  const language = cleanEnvValue(raw.language) || DEFAULT_WHATSAPP_LANGUAGE;

  const missingConfig: string[] = [];
  if (!apiKey) missingConfig.push("INFOBIP_API_KEY");
  if (!base) missingConfig.push("INFOBIP_BASE_URL");
  if (!sender) missingConfig.push("INFOBIP_WHATSAPP_SENDER");

  const isGenericBaseUrl = base ? new URL(base).hostname.toLowerCase() === "api.infobip.com" : false;
  const preview = maskApiKey(apiKey);
  const keyDebug: InfobipKeyDebug = {
    configured: Boolean(apiKey),
    preview,
    length: apiKey.length,
    rawLength: rawUntrimmedKey.length,
    sha256Prefix: keySha256Prefix(apiKey),
    hadAppPrefix,
    hadBearerPrefix,
    hadQuotes,
    hasWhitespace,
    hasNonAsciiOrControl,
    matchesInfobipFormat,
    authScheme: "App",
    authHeaderFormat: "Authorization: App <trimmed-INFOBIP_API_KEY>",
    authHeaderPreview: apiKey ? `App ${preview}` : "(missing)",
  };

  let hint: string | null = null;
  if (missingConfig.length > 0) {
    hint =
      missingConfig.length === 1 && missingConfig[0] === "INFOBIP_API_KEY"
        ? "Set the INFOBIP_API_KEY environment variable (Cloud Run secret) before sending WhatsApp messages."
        : `Set ${missingConfig.join(", ")} in the Cloud Run service environment before sending WhatsApp messages.`;
  } else if (isGenericBaseUrl) {
    hint =
      "INFOBIP_BASE_URL is set to generic api.infobip.com. Infobip WhatsApp API calls require your account-specific personalized base URL (e.g. https://xxxxx.api.infobip.com) or Infobip returns 401 Invalid login details.";
  } else if (hasWhitespace || hasNonAsciiOrControl) {
    hint = "INFOBIP_API_KEY contains whitespace, control characters, or non-ASCII characters; re-paste the raw Infobip API key.";
  } else if (hadBearerPrefix) {
    hint = "INFOBIP_API_KEY started with 'Bearer '/'ApiKey '; Infobip requires 'Authorization: App <API_KEY>' (prefix auto-replaced with 'App ').";
  }

  return {
    base,
    baseUrlRaw,
    sender,
    senderRaw,
    apiKey,
    language,
    missingConfig,
    isGenericBaseUrl,
    keyDebug,
    endpoint: base ? `${base}${TEXT_ENDPOINT}` : null,
    hint,
  };
}

/** Masked diagnostics, safe to return to the calling workers. */
export function getInfobipDiagnostics(raw: RawInfobipEnv = readInfobipEnv()): InfobipDiagnostics {
  const info = analyzeInfobipEnv(raw);
  return {
    configured: info.missingConfig.length === 0,
    missingConfig: info.missingConfig,
    baseUrl: info.base || null,
    baseUrlRaw: info.baseUrlRaw,
    isGenericBaseUrl: info.isGenericBaseUrl,
    sender: info.sender ? info.sender.slice(0, 24) : null,
    senderRaw: info.senderRaw,
    language: info.language,
    endpoint: info.endpoint,
    apiKey: info.keyDebug,
    hint: info.hint,
  };
}

export type InfobipConfiguration =
  | {
      ok: true;
      base: string;
      sender: string;
      apiKey: string;
      language: string;
      isGenericBaseUrl: boolean;
      keyDebug: InfobipKeyDebug;
    }
  | {
      ok: false;
      error: string;
      missingConfig: string[];
    };

let warnedGenericBaseUrl = false;

export function getInfobipConfiguration(raw: RawInfobipEnv = readInfobipEnv()): InfobipConfiguration {
  const info = analyzeInfobipEnv(raw);
  if (!info.base || !info.sender || !info.apiKey) {
    console.error(
      "[housika-whatsapp:config]",
      JSON.stringify({
        missingConfig: info.missingConfig,
        baseUrl: info.base || null,
        baseUrlRaw: info.baseUrlRaw,
        sender: info.sender || null,
        senderRaw: info.senderRaw,
        apiKey: info.keyDebug.preview,
        hint: info.hint,
      })
    );
    return {
      ok: false,
      error: `Missing or invalid Infobip configuration: ${info.missingConfig.join(", ")}`,
      missingConfig: info.missingConfig,
    };
  }
  if (!warnedGenericBaseUrl && info.isGenericBaseUrl) {
    warnedGenericBaseUrl = true;
    console.error(
      "[housika-whatsapp:config] INFOBIP_BASE_URL is the generic api.infobip.com; use the account-specific URL from the Infobip portal dashboard or sends may fail with HTTP 401."
    );
  }
  return {
    ok: true,
    base: info.base,
    sender: info.sender.slice(0, 24),
    apiKey: info.apiKey,
    language: info.language,
    isGenericBaseUrl: info.isGenericBaseUrl,
    keyDebug: info.keyDebug,
  };
}
