// Low-level Infobip WhatsApp HTTP client: POST with transient retries,
// unified error parsing (legacy + new Infobip error models), and result
// mapping. Ported from housika-admin/server/utils/whatsapp.ts.

import type { InfobipKeyDebug } from "./infobip-config.js";

export type SendErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_RECIPIENT"
  | "INFOBIP_CONFIG"
  | "INFOBIP_AUTH"
  | "WHATSAPP_WINDOW_EXPIRED"
  | "INFOBIP_ERROR";

export interface SendSuccess {
  ok: true;
  messageId?: string;
  status: string;
  httpStatus: number;
  to: string;
  language?: string;
}

export interface SendFailure {
  ok: false;
  error: string;
  code: SendErrorCode;
  httpStatus?: number;
  windowExpired: boolean;
  to?: string;
  language?: string;
  infobipResponse?: unknown;
}

export type SendResult = SendSuccess | SendFailure;

// Infobip status groupIds:
// 0 = ACCEPTED, 1 = PENDING, 2 = UNDELIVERABLE, 3 = DELIVERED, 4 = EXPIRED, 5 = REJECTED
const FAILURE_GROUP_IDS = new Set([2, 4, 5]);
const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const REQUEST_TIMEOUT_MS = 15000;

export function isWindowExpiredText(text: string): boolean {
  return /131047|re-engagement|24[- ]?hour|outside.*window|session.*expired/i.test(text);
}

/** Extracts a human-readable message from either Infobip error model. */
export function parseInfobipError(payload: unknown, httpStatus: number, rawText?: string): string {
  const parts: string[] = [];
  const record = (payload && typeof payload === "object" ? payload : null) as Record<string, unknown> | null;

  // 1. Legacy model: { requestError: { serviceException: { messageId, text, validationErrors } } }
  const serviceException = record?.requestError as
    | { serviceException?: { messageId?: unknown; text?: unknown; validationErrors?: unknown } }
    | undefined;
  const exception = serviceException?.serviceException;
  if (exception && typeof exception === "object") {
    if (typeof exception.messageId === "string" && exception.messageId.trim()) {
      parts.push(exception.messageId.trim());
    }
    if (typeof exception.text === "string" && exception.text.trim()) {
      parts.push(exception.text.trim());
    }
    if (exception.validationErrors && typeof exception.validationErrors === "object") {
      const details = Object.entries(exception.validationErrors as Record<string, unknown>)
        .map(([field, errs]) => `${field}: ${Array.isArray(errs) ? errs.join(", ") : String(errs)}`)
        .join("; ");
      if (details) parts.push(details);
    }
  }

  // 2. Unified model: { errorCode, description, action, violations: [{ property, violation }] }
  if (parts.length === 0 && record) {
    if (typeof record.errorCode === "string" && record.errorCode.trim()) {
      parts.push(record.errorCode.trim());
    }
    if (typeof record.description === "string" && record.description.trim()) {
      parts.push(record.description.trim());
    }
    if (Array.isArray(record.violations) && record.violations.length > 0) {
      const violationText = record.violations
        .map((item) => {
          const violation = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
          return [violation.property, violation.violation].filter(Boolean).join(": ");
        })
        .filter(Boolean)
        .join("; ");
      if (violationText) parts.push(violationText);
    }
    if (typeof record.action === "string" && record.action.trim()) {
      parts.push(record.action.trim());
    }
  }

  if (parts.length > 0) {
    return parts.join(" — ").slice(0, 1000);
  }
  if (rawText && rawText.trim()) {
    return `Infobip HTTP ${httpStatus}: ${rawText.trim().slice(0, 500)}`;
  }
  return `Infobip request failed (HTTP ${httpStatus})`;
}

/** Bounds an Infobip response body before echoing it back to callers. */
export function truncateForResponse(value: unknown, maxChars = 4000): unknown {
  try {
    const text = JSON.stringify(value ?? null);
    if (text.length <= maxChars) return value ?? null;
    return { truncated: true, preview: text.slice(0, maxChars) };
  } catch {
    return { truncated: true, preview: String(value).slice(0, maxChars) };
  }
}

export interface PostConfig {
  base: string;
  apiKey: string;
  sender?: string;
  isGenericBaseUrl?: boolean;
  keyDebug?: InfobipKeyDebug;
}

export interface PostResult {
  ok: boolean;
  error?: string;
  httpStatus: number;
  endpoint: string;
  messageId?: string;
  status?: string;
  infobipResponse: unknown;
  windowExpired: boolean;
  authError: boolean;
}

function mapPostResult(
  payload: unknown,
  httpStatus: number,
  rawText: string,
  endpoint: string
): PostResult {
  const infobipResponse =
    payload !== null && payload !== undefined
      ? payload
      : rawText
        ? { rawBody: rawText }
        : { emptyBody: true, httpStatus };

  if (httpStatus < 200 || httpStatus >= 300) {
    const error = parseInfobipError(payload, httpStatus, rawText);
    return {
      ok: false,
      error,
      httpStatus,
      endpoint,
      infobipResponse,
      windowExpired: httpStatus === 401 ? false : isWindowExpiredText(error),
      authError: httpStatus === 401,
    };
  }
  // Support both bulk response shape { messages: [...] } and single shape { messageId, status }
  const record = (payload && typeof payload === "object" ? payload : null) as Record<string, unknown> | null;
  const messages = record?.messages;
  const first = Array.isArray(messages) ? messages[0] : undefined;
  const result = (first && typeof first === "object" ? first : null) as Record<string, unknown> | null;
  const single =
    result ?? (record?.status || record?.messageId ? record : null);

  if (!single) {
    return {
      ok: false,
      error: "Infobip returned no message result",
      httpStatus,
      endpoint,
      infobipResponse,
      windowExpired: false,
      authError: false,
    };
  }
  const status = (single.status && typeof single.status === "object" ? single.status : {}) as Record<string, unknown>;
  if (typeof status.groupId === "number" && FAILURE_GROUP_IDS.has(status.groupId)) {
    const error =
      [status.name, status.description].filter(Boolean).join(" — ") || "Infobip rejected the message";
    return {
      ok: false,
      error: String(error),
      httpStatus,
      endpoint,
      messageId: typeof single.messageId === "string" ? single.messageId : undefined,
      infobipResponse,
      windowExpired: isWindowExpiredText(String(error)),
      authError: false,
    };
  }
  const statusText =
    (typeof status.description === "string" && status.description) ||
    (typeof status.groupName === "string" && status.groupName) ||
    "Accepted";
  return {
    ok: true,
    httpStatus,
    endpoint,
    messageId: typeof single.messageId === "string" ? single.messageId : undefined,
    status: statusText,
    infobipResponse,
    windowExpired: false,
    authError: false,
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function authHintFor401(config: PostConfig): string {
  if (config.isGenericBaseUrl) {
    return "INFOBIP_BASE_URL is api.infobip.com; Infobip requires your personalized account base URL (e.g. xxxxx.api.infobip.com) or requests fail with 401 Invalid login details.";
  }
  if (config.keyDebug?.hasWhitespace) {
    return "INFOBIP_API_KEY contains whitespace or line breaks; re-paste the raw key without spaces or newlines.";
  }
  if (config.keyDebug?.hadBearerPrefix) {
    return "INFOBIP_API_KEY had a 'Bearer ' prefix; Infobip uses 'App <API_KEY>'.";
  }
  return (
    `Infobip returned 401 Invalid login details for ${config.base} using key ${config.keyDebug?.preview || "(unknown)"}. ` +
    "Verify that INFOBIP_API_KEY (active key with whatsapp:message:send scope) and INFOBIP_BASE_URL belong to the same " +
    "Infobip account. If the key carries an IP allowlist in the Infobip portal, either remove the restriction or give this " +
    "Cloud Run service a static egress IP (Serverless VPC connector + Cloud NAT) and allowlist it."
  );
}

/**
 * POSTs JSON to Infobip with one retry on transient failures (429/5xx or
 * rate-limit text), honoring Retry-After up to 1500ms.
 */
export async function postInfobipJson(
  config: PostConfig,
  endpoint: string,
  body: Record<string, unknown>
): Promise<PostResult> {
  const url = `${config.base}${endpoint}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `App ${config.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not reach Infobip";
      console.error("[housika-whatsapp:infobip-network]", JSON.stringify({ endpoint: url, error: message }));
      return {
        ok: false,
        error: message,
        httpStatus: 502,
        endpoint: url,
        infobipResponse: { networkError: true, message, endpoint: url },
        windowExpired: false,
        authError: false,
      };
    }
    const rawText = await res.text().catch(() => "");
    let payload: unknown = null;
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }
    const parsed = mapPostResult(payload, res.status, rawText, url);
    if (!parsed.ok) {
      console.error(
        "[housika-whatsapp:infobip-error]",
        JSON.stringify({
          error: parsed.error,
          httpStatus: res.status,
          endpoint: url,
          ...(res.status === 401 ? { hint: authHintFor401(config) } : {}),
          infobipResponse: truncateForResponse(parsed.infobipResponse),
        })
      );
    }
    const isTransient =
      !parsed.ok &&
      attempt === 0 &&
      (TRANSIENT_HTTP_STATUSES.has(res.status) ||
        /130429|131056|rate limit|too many requests/i.test(parsed.error ?? ""));
    if (isTransient) {
      const retryAfterSec = Number(res.headers.get("retry-after"));
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 1500) : 450;
      await sleep(delayMs);
      continue;
    }
    return parsed;
  }
  return {
    ok: false,
    error: "Infobip request failed after retry",
    httpStatus: 502,
    endpoint: url,
    infobipResponse: { error: "Infobip request failed after retry", endpoint: url },
    windowExpired: false,
    authError: false,
  };
}
