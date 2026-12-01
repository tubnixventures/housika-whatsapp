// Phone normalization for Infobip WhatsApp sends.
//
// Ported from housika-admin/server/utils/phone.ts (plus the `whatsapp:`
// prefix tolerance from housika-app) so this service accepts exactly the
// same recipient inputs the Cloudflare Workers used to send.

export interface PhoneCountry {
  code: string;
  name: string;
  prefix: string;
  localPrefix: string;
  displayName: string;
  nationalLength: number;
}

export const PHONE_COUNTRIES: PhoneCountry[] = [
  {
    code: "KE",
    name: "Kenya",
    prefix: "+254",
    localPrefix: "0",
    displayName: "Kenya (+254)",
    nationalLength: 9,
  },
];

export const DEFAULT_COUNTRY_CODE = "KE";

// Infobip WhatsApp BSUID (Business Scoped User ID), e.g. "KE.2547...".
// Accepted as a recipient as-is, without phone normalization.
const WHATSAPP_BSUID_PATTERN = /^[A-Z]{2}\.[A-Za-z0-9._-]{1,128}$/;

export function isWhatsAppBsuid(value: string): boolean {
  return WHATSAPP_BSUID_PATTERN.test(value);
}

function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

function getCountry(code: string): PhoneCountry | undefined {
  return PHONE_COUNTRIES.find((country) => country.code.toUpperCase() === code.toUpperCase());
}

function isValidE164Length(digits: string): boolean {
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0");
}

function findCountryByPrefix(digits: string): PhoneCountry | undefined {
  return [...PHONE_COUNTRIES]
    .sort((a, b) => b.prefix.length - a.prefix.length)
    .find((country) => digits.startsWith(country.prefix.replace("+", "")));
}

function isValidNationalNumber(digits: string, country: PhoneCountry): boolean {
  const prefix = country.prefix.replace("+", "");
  return digits.startsWith(prefix) && digits.length === prefix.length + country.nationalLength;
}

/**
 * Autodetects Kenyan local formats (07..., 01..., 7..., +25407..., 2547...),
 * 00-prefixed international trunk numbers, and international E.164 numbers
 * (with or without leading "+") into canonical E.164 (+<digits>).
 */
export function normalizePhone(input: unknown, countryCode = DEFAULT_COUNTRY_CODE): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim().replace(/^whatsapp:/i, "").trim();
  if (!raw) return null;
  const digits = onlyDigits(raw);
  if (!digits) return null;

  const defaultCountry = getCountry(countryCode);
  const defaultPrefix = defaultCountry?.prefix.replace("+", "") || "254";

  // Normalize "+25407..." / "25407..." accidental leading 0 after KE country code
  if (digits.startsWith(`${defaultPrefix}0`) && digits.length === defaultPrefix.length + 10) {
    return `+${defaultPrefix}${digits.slice(defaultPrefix.length + 1)}`;
  }

  // Handle "+" or international "00" dialing prefix automatically
  if (raw.startsWith("+") || raw.startsWith("00")) {
    const clean = raw.startsWith("+") ? digits : digits.slice(2);
    if (!isValidE164Length(clean)) return null;
    const matchedCountry = findCountryByPrefix(clean);
    if (matchedCountry && !isValidNationalNumber(clean, matchedCountry)) return null;
    return `+${clean}`;
  }

  const matchedCountry = findCountryByPrefix(digits);
  if (matchedCountry) {
    if (!isValidNationalNumber(digits, matchedCountry)) return null;
    return `+${digits}`;
  }

  // Local Kenyan national format: 07XXXXXXXX or 01XXXXXXXX (10 digits)
  if (
    defaultCountry &&
    digits.startsWith(defaultCountry.localPrefix) &&
    digits.length === defaultCountry.localPrefix.length + defaultCountry.nationalLength
  ) {
    return `${defaultCountry.prefix}${digits.slice(defaultCountry.localPrefix.length)}`;
  }

  // Bare 9-digit local Kenyan mobile number (7XXXXXXXX or 1XXXXXXXX)
  if (
    defaultCountry &&
    digits.length === defaultCountry.nationalLength &&
    (digits.startsWith("7") || digits.startsWith("1"))
  ) {
    return `${defaultCountry.prefix}${digits}`;
  }

  // Fallback autodetect for international E.164 digit strings entered without "+"
  if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith("0")) {
    return `+${digits}`;
  }

  return null;
}

/** Normalizes stored input to digits-only international format for Infobip, or null. */
export function formatPhoneInfobip(stored: unknown): string | null {
  const e164 = normalizePhone(stored);
  if (e164) return e164.slice(1);
  if (typeof stored !== "string" || !stored.trim()) return null;
  const digits = onlyDigits(stored.trim());
  if (isValidE164Length(digits)) {
    return digits;
  }
  return null;
}

/** Digits-only Infobip recipient; BSUIDs are rejected here (use resolveWhatsAppRecipient). */
export function toInfobipPhone(value: unknown): string | false {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || isWhatsAppBsuid(trimmed)) return false;
  return formatPhoneInfobip(trimmed) || false;
}

/** Accepts either a phone number (any local/international format) or a BSUID. */
export function resolveWhatsAppRecipient(value: unknown): string | false {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isWhatsAppBsuid(trimmed)) return trimmed;
  return toInfobipPhone(trimmed);
}

/** Masks a recipient for logs: "254712***21", BSUIDs keep their prefix only. */
export function maskRecipient(value: string): string {
  if (isWhatsAppBsuid(value)) return `${value.slice(0, 6)}***`;
  const digits = onlyDigits(value);
  if (digits.length <= 6) return "***";
  return `${digits.slice(0, 6)}***${digits.slice(-2)}`;
}
