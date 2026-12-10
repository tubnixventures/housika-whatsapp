// Zod request schemas for the HTTP API. Placeholders are sanitized again
// at send time; these bounds only reject obviously wrong requests early.

import { z } from "zod";

const toField = z.string().trim().min(1).max(180);
const nameField = (label: string) => z.string().trim().min(1, `${label} is required`).max(200);
const refField = (label: string, max = 100) => z.string().trim().min(1, `${label} is required`).max(max);

const buttonSchema = z
  .object({
    type: z.enum(["URL", "QUICK_REPLY", "COPY_CODE", "PHONE_NUMBER"]),
    parameter: z.string().trim().min(1).max(2048),
  })
  .strict();

export const templateRequestSchema = z
  .object({
    to: toField,
    templateName: z.string().trim().min(1).max(100),
    placeholders: z.array(z.string().max(1000)).max(20).default([]),
    buttons: z.array(buttonSchema).max(10).optional(),
    language: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2,3}([_-][A-Za-z]{2})?$/, "language must look like en, en_GB or en-GB")
      .max(11)
      .optional(),
    callbackData: z.string().max(4000).optional(),
  })
  .strict();

export const textRequestSchema = z
  .object({
    to: toField,
    text: z.string().trim().min(1).max(4096),
    replyToMessageId: z.string().trim().min(1).max(200).optional(),
    callbackData: z.string().max(4000).optional(),
  })
  .strict();

export const mediaRequestSchema = z
  .object({
    url: z.string().trim().min(1).max(2048),
  })
  .strict();

export const otpRequestSchema = z
  .object({
    to: toField,
    otp: z.string().trim().min(1).max(32),
  })
  .strict();

export const bookingRequestSchema = z
  .object({
    to: toField,
    landlordName: nameField("landlordName"),
    propertyName: nameField("propertyName"),
    unitNumber: refField("unitNumber"),
    bookingRef: refField("bookingRef"),
  })
  .strict();

export const bookingApprovedSchema = z
  .object({
    to: toField,
    tenantName: nameField("tenantName"),
    propertyName: nameField("propertyName"),
    unitNumber: refField("unitNumber"),
    landlordContact: z.string().trim().min(1).max(180),
  })
  .strict();

export const listingSuccessSchema = z
  .object({
    to: toField,
    landlordName: nameField("landlordName"),
    propertyName: nameField("propertyName"),
    location: nameField("location"),
    unitsCount: z.string().trim().min(1).max(10),
  })
  .strict();

export const createTenantSchema = z
  .object({
    to: toField,
    tenantName: nameField("tenantName"),
    landlordName: nameField("landlordName"),
    propertyName: nameField("propertyName"),
    unitNumber: refField("unitNumber"),
  })
  .strict();

export type TemplateRequest = z.infer<typeof templateRequestSchema>;
export type TextRequest = z.infer<typeof textRequestSchema>;
export type OtpRequest = z.infer<typeof otpRequestSchema>;
export type BookingRequest = z.infer<typeof bookingRequestSchema>;
export type BookingApproved = z.infer<typeof bookingApprovedSchema>;
export type ListingSuccess = z.infer<typeof listingSuccessSchema>;
export type CreateTenant = z.infer<typeof createTenantSchema>;

/** Flattens Zod issues into one readable line for API error responses. */
export function formatZodError(error: z.ZodError): string {
  const details = error.issues.map((issue) => {
    const path = issue.path.join(".") || "body";
    return `${path}: ${issue.message}`;
  });
  return details.length ? details.join("; ").slice(0, 1000) : "Invalid request body";
}
