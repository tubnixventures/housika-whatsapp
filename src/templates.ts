// Named Housika template senders: the exact templates housika-app and
// housika-admin send today, with the same placeholders, buttons, and
// callback data — so the workers can swap their local senders for these
// endpoints without changing message content.

import { sendTemplate } from "./infobip-send.js";
import type { SendResult } from "./infobip-client.js";

export const TEMPLATE_NAMES = {
  otp: "otptemplate",
  bookingRequest: "housikbooking",
  bookingApproved: "housikabookingapproved",
  listingSuccess: "housikalistingsuccessfull",
  createTenant: "createtenant",
} as const;

/** OTP via `otptemplate` (Authentication category, copy-code button). */
export async function sendOtp(input: { to: string; otp: string }): Promise<SendResult> {
  // Authentication templates carry the code as a URL button parameter (Meta
  // convention per the Infobip auth-template guide); a COPY_CODE parameter is
  // accepted with 200 but later fails delivery with 7008 "Failed to match
  // template parameters". On any sync 400, fall back to a body-only send.
  // Returns the first error if both attempts fail.
  const first = await sendTemplate({
    to: input.to,
    templateName: TEMPLATE_NAMES.otp,
    placeholders: [input.otp],
    buttons: [{ type: "URL", parameter: input.otp }],
  });
  if (first.ok) return first;
  if (!first.ok && first.httpStatus === 400 && first.code === "INFOBIP_ERROR") {
    const retry = await sendTemplate({
      to: input.to,
      templateName: TEMPLATE_NAMES.otp,
      placeholders: [input.otp],
    });
    if (retry.ok) return retry;
  }
  return first;
}

/** Landlord booking request with approve:/reject: quick replies. */
export async function sendBookingRequest(input: {
  to: string;
  landlordName: string;
  propertyName: string;
  unitNumber: string;
  bookingRef: string;
}): Promise<SendResult> {
  return sendTemplate({
    to: input.to,
    templateName: TEMPLATE_NAMES.bookingRequest,
    placeholders: [input.landlordName, input.propertyName, input.unitNumber, input.bookingRef],
    buttons: [
      { type: "QUICK_REPLY", parameter: `approve:${input.bookingRef}` },
      { type: "QUICK_REPLY", parameter: `reject:${input.bookingRef}` },
    ],
    callbackData: `housika:booking-request:${input.bookingRef}`,
  });
}

/** Tenant booking-approved notice with the landlord contact. */
export async function sendBookingApproved(input: {
  to: string;
  tenantName: string;
  propertyName: string;
  unitNumber: string;
  landlordContact: string;
}): Promise<SendResult> {
  return sendTemplate({
    to: input.to,
    templateName: TEMPLATE_NAMES.bookingApproved,
    placeholders: [input.tenantName, input.propertyName, input.unitNumber, input.landlordContact],
  });
}

/** Landlord listing-activated notice. */
export async function sendListingSuccess(input: {
  to: string;
  landlordName: string;
  propertyName: string;
  location: string;
  unitsCount: string;
}): Promise<SendResult> {
  return sendTemplate({
    to: input.to,
    templateName: TEMPLATE_NAMES.listingSuccess,
    placeholders: [input.landlordName, input.propertyName, input.location, input.unitsCount],
  });
}

/** Tenant account-created notice: placeholders are tenant, landlord, property, unit. */
export async function sendCreateTenant(input: {
  to: string;
  tenantName: string;
  landlordName: string;
  propertyName: string;
  unitNumber: string;
}): Promise<SendResult> {
  return sendTemplate({
    to: input.to,
    templateName: TEMPLATE_NAMES.createTenant,
    placeholders: [input.tenantName, input.landlordName, input.propertyName, input.unitNumber],
    callbackData: `housika:create-tenant:${input.tenantName}`,
  });
}
