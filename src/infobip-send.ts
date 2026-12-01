// Template and session-text sends on top of the Infobip client.
//
// Behavior ported from the workers:
// - housika-app: en_GB -> en -> en_US language fallback, OTP body-only retry.
// - housika-admin: locale retry on 132001/translation errors, QUICK_REPLY
//   stripping and OTP body-only retry on button/parameter mismatches.

import { randomUUID } from "node:crypto";
import {
  getInfobipConfiguration,
  TEMPLATE_ENDPOINT,
  TEXT_ENDPOINT,
  type InfobipConfiguration,
} from "./infobip-config.js";
import {
  postInfobipJson,
  truncateForResponse,
  type PostResult,
  type SendFailure,
  type SendResult,
} from "./infobip-client.js";
import { resolveWhatsAppRecipient } from "./phone.js";

export type TemplateButtonType = "URL" | "QUICK_REPLY" | "COPY_CODE" | "PHONE_NUMBER";

export interface TemplateButton {
  type: TemplateButtonType;
  parameter: string;
}

export interface TemplateSendInput {
  to: string;
  templateName: string;
  placeholders: string[];
  buttons?: TemplateButton[];
  language?: string;
  callbackData?: string;
}

export interface TextSendInput {
  to: string;
  text: string;
  replyToMessageId?: string;
  callbackData?: string;
}

const MAX_WHATSAPP_TEXT_LENGTH = 4096;
const MAX_PLACEHOLDER_LENGTH = 1000;
const MAX_MESSAGE_ID_LENGTH = 200;
const MAX_CALLBACK_DATA_LENGTH = 4000;
const MAX_RECIPIENT_LENGTH = 150;

type ReadyConfig = Extract<InfobipConfiguration, { ok: true }>;

// Meta & Infobip reject template placeholders with newlines, tabs, or
// 4+ consecutive spaces, and empty placeholders.
function sanitizePlaceholder(value: unknown, fallback = "-"): string {
  const clean = String(value ?? "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PLACEHOLDER_LENGTH);
  return clean || fallback;
}

function toSendFailure(
  result: PostResult,
  extra: { to?: string; language?: string }
): SendFailure {
  return {
    ok: false,
    error: result.error ?? "Infobip request failed",
    code: result.authError
      ? "INFOBIP_AUTH"
      : result.windowExpired
        ? "WHATSAPP_WINDOW_EXPIRED"
        : "INFOBIP_ERROR",
    httpStatus: result.httpStatus,
    windowExpired: result.windowExpired,
    ...(extra.to ? { to: extra.to } : {}),
    ...(extra.language ? { language: extra.language } : {}),
    infobipResponse: truncateForResponse(result.infobipResponse),
  };
}

function invalidRecipient(to: unknown): SendFailure {
  return {
    ok: false,
    error: `Invalid WhatsApp recipient: ${String(to ?? "(empty)").slice(0, 80)}`,
    code: "INVALID_RECIPIENT",
    windowExpired: false,
  };
}

function invalidInput(error: string): SendFailure {
  return { ok: false, error, code: "VALIDATION_ERROR", windowExpired: false };
}

function missingConfig(config: Extract<InfobipConfiguration, { ok: false }>): SendFailure {
  return { ok: false, error: config.error, code: "INFOBIP_CONFIG", windowExpired: false };
}

async function postTemplateRequest(
  config: ReadyConfig,
  input: {
    to: string;
    messageId: string;
    templateName: string;
    language: string;
    placeholders: string[];
    buttons?: TemplateButton[];
    callbackData?: string;
  }
): Promise<PostResult> {
  return postInfobipJson(config, TEMPLATE_ENDPOINT, {
    messages: [
      {
        from: config.sender,
        to: input.to.slice(0, MAX_RECIPIENT_LENGTH),
        messageId: input.messageId.slice(0, MAX_MESSAGE_ID_LENGTH),
        content: {
          templateName: input.templateName,
          language: input.language,
          templateData: {
            body: { placeholders: input.placeholders },
            ...(input.buttons?.length
              ? {
                  buttons: input.buttons.map((button) => ({
                    type: button.type,
                    parameter: button.parameter.slice(0, button.type === "URL" ? 2048 : 128),
                  })),
                }
              : {}),
          },
        },
        ...(input.callbackData ? { callbackData: input.callbackData.slice(0, MAX_CALLBACK_DATA_LENGTH) } : {}),
      },
    ],
  });
}

const isLanguageError = (result: PostResult): boolean =>
  !result.ok &&
  result.httpStatus === 400 &&
  /language|translation|132001|does not exist/i.test(result.error ?? "");

const isButtonMismatch = (result: PostResult): boolean =>
  !result.ok &&
  result.httpStatus === 400 &&
  /button|templateData|parameter|132000|132012|copy_code/i.test(result.error ?? "");

export async function sendTemplate(input: TemplateSendInput): Promise<SendResult> {
  const config = getInfobipConfiguration();
  if (!config.ok) return missingConfig(config);
  const recipient = resolveWhatsAppRecipient(input.to);
  if (!recipient) return invalidRecipient(input.to);
  const templateName = input.templateName?.trim();
  if (!templateName) return invalidInput("WhatsApp template name is required");
  if (!Array.isArray(input.placeholders) || input.placeholders.some((value) => typeof value !== "string")) {
    return invalidInput("Invalid WhatsApp template placeholders");
  }
  if (
    input.buttons?.some(
      (button) =>
        !button?.parameter || !["URL", "QUICK_REPLY", "COPY_CODE", "PHONE_NUMBER"].includes(button.type)
    )
  ) {
    return invalidInput("Invalid WhatsApp template buttons");
  }

  const placeholders = input.placeholders.map((value) => sanitizePlaceholder(value));
  const messageId = randomUUID();
  const explicitLanguage = input.language?.trim() || "";
  // An explicitly requested language is honored exactly; otherwise the
  // configured default is tried first with en_* fallbacks on 132001-style
  // "template does not exist in this language" errors.
  const primaryLanguage = explicitLanguage || config.language;
  const localeCandidates = [...new Set([primaryLanguage, "en_GB", "en", "en_US"].filter(Boolean))];
  let activeLanguage = primaryLanguage;

  let result = await postTemplateRequest(config, {
    to: recipient,
    messageId,
    templateName,
    language: activeLanguage,
    placeholders,
    buttons: input.buttons,
    callbackData: input.callbackData,
  });

  if (!explicitLanguage && isLanguageError(result)) {
    for (const candidate of localeCandidates) {
      if (candidate === activeLanguage) continue;
      const retry = await postTemplateRequest(config, {
        to: recipient,
        messageId,
        templateName,
        language: candidate,
        placeholders,
        buttons: input.buttons,
        callbackData: input.callbackData,
      });
      result = retry;
      activeLanguage = candidate;
      if (retry.ok || !isLanguageError(retry)) break;
    }
  }

  if (isButtonMismatch(result) && input.buttons?.length) {
    if (input.buttons.some((button) => button.type === "QUICK_REPLY")) {
      // Some template registrations reject quick-reply parameters; retry
      // with the remaining buttons (or none) before giving up.
      const rest = input.buttons.filter((button) => button.type !== "QUICK_REPLY");
      result = await postTemplateRequest(config, {
        to: recipient,
        messageId,
        templateName,
        language: activeLanguage,
        placeholders,
        buttons: rest.length ? rest : undefined,
        callbackData: input.callbackData,
      });
    } else if (templateName === "otptemplate") {
      // otptemplate is registered with a copy-code button (code sent as a URL
      // button parameter); if the account ever rejects the button payload
      // with a sync 400, retry as a plain body-only send.
      result = await postTemplateRequest(config, {
        to: recipient,
        messageId,
        templateName,
        language: activeLanguage,
        placeholders,
        buttons: undefined,
        callbackData: input.callbackData,
      });
    }
  }

  if (!result.ok) return toSendFailure(result, { to: recipient, language: activeLanguage });
  return {
    ok: true,
    messageId: result.messageId,
    status: result.status ?? "Accepted",
    httpStatus: result.httpStatus,
    to: recipient,
    language: activeLanguage,
  };
}

export async function sendText(input: TextSendInput): Promise<SendResult> {
  const config = getInfobipConfiguration();
  if (!config.ok) return missingConfig(config);
  const recipient = resolveWhatsAppRecipient(input.to);
  if (!recipient) return invalidRecipient(input.to);
  const text = input.text?.trim() ?? "";
  if (!text || text.length > MAX_WHATSAPP_TEXT_LENGTH) {
    return invalidInput("Message must contain 1 to 4096 characters");
  }
  const requestBody: Record<string, unknown> = {
    from: config.sender,
    to: recipient.slice(0, MAX_RECIPIENT_LENGTH),
    messageId: randomUUID(),
    content: /https?:\/\/\S+/i.test(text) ? { text, previewUrl: true } : { text },
    ...(input.replyToMessageId
      ? { context: { replyToMessageId: input.replyToMessageId.slice(0, MAX_MESSAGE_ID_LENGTH) } }
      : {}),
    ...(input.callbackData ? { callbackData: input.callbackData.slice(0, MAX_CALLBACK_DATA_LENGTH) } : {}),
  };
  const result = await postInfobipJson(config, TEXT_ENDPOINT, requestBody);
  if (!result.ok) return toSendFailure(result, { to: recipient });
  return {
    ok: true,
    messageId: result.messageId,
    status: result.status ?? "Accepted",
    httpStatus: result.httpStatus,
    to: recipient,
  };
}
