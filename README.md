# housika-whatsapp

WhatsApp gateway on Cloud Run, consumed by `housika-app`, `housika-admin`, and `housika-scheduler`.

## Why this exists

Cloudflare Worker egress previously caused Infobip authentication failures in production. Outbound messages now go through this Cloud Run service, keeping the Infobip provider credential in one place. Admin attachment downloads also use the media proxy, so the Admin, App, and Scheduler Workers do not need Infobip API credentials.

This service centralizes provider credentials for outbound messages and inbound media downloads. Workers send messages through this API; Admin attachment downloads are proxied here so provider credentials never need to be held by the workers.

## API

Every `/v1/*` request must assert the Housika origin. Outbound send routes retain the existing origin guard. Media URLs are restricted to the configured Infobip host and `/whatsapp/` path, redirects are rejected, and downloads are capped at 25 MB. `GET /health` and `GET /` are public for Cloud Run health checks.
| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness probe |
| `GET /v1/diagnostics` | Masked Infobip config + hints (200 configured, 503 not) |
| `POST /v1/whatsapp/media` | Housika-origin-guarded proxy for inbound media downloads |
| `POST /v1/whatsapp/template` | Generic template send |
| `POST /v1/whatsapp/text` | Session text (24h customer-service window only) |
| `POST /v1/whatsapp/otp` | OTP via `otptemplate` (copy-code button, body-only fallback) |
| `POST /v1/whatsapp/booking-request` | `housikbooking` + approve/reject quick replies |
| `POST /v1/whatsapp/booking-approved` | `housikabookingapproved` tenant notice |
| `POST /v1/whatsapp/listing-success` | `housikalistingsuccessfull` landlord notice |

`to` accepts anything the workers accepted: `0712...`, `+254712...`, `254712...`, `whatsapp:+254...`, international numbers, and BSUIDs (`KE.xxx`).

Success:

```json
{ "success": true, "messageId": "...", "status": "Accepted", "to": "254712345678", "language": "en_GB" }
```

Failure:

```json
{ "success": false, "error": "...", "code": "INFOBIP_ERROR", "httpStatus": 400, "windowExpired": false }
```

Error codes and their HTTP status:

| Code | Status | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Bad JSON or schema violation |
| `FORBIDDEN_ORIGIN` | 403 | Missing/off-domain `Origin` (must be housika.co.ke) |
| `WHATSAPP_WINDOW_EXPIRED` | 409 | Session text outside the 24h window |
| `INVALID_RECIPIENT` | 422 | Unparseable `to` |
| `INFOBIP_ERROR` | 502 | Infobip rejected/failed the send, or is unreachable |
| `INFOBIP_AUTH` | 502 | Infobip 401 — key/base-URL mismatch or IP allowlist |
| `INFOBIP_CONFIG` | 503 | Service-side Infobip env missing/invalid |

Behavior ported from the workers, so message content is unchanged: KE phone normalization, `en_GB` → `en` → `en_US` language fallback (only when the caller doesn't pin a language), QUICK_REPLY-stripping and OTP body-only retries on button/parameter mismatches, transient (429/5xx) retry honoring `Retry-After`, and masked phone numbers in logs.

## Environment

| Variable | Required | Notes |
|---|---|---|
| `INFOBIP_API_KEY` | yes | Provider credential; set only as a Cloud Run secret. |
| `PORT` | no | Injected by Cloud Run (default `8080`). |

## Local development

Install dependencies, then set `INFOBIP_API_KEY` in the local process environment before running `npm run dev`. Do not put secret values in source or tracked environment examples. `npm test` uses dummy test credentials and makes no live provider calls.

## Deploy to Cloud Run

Create the Infobip API key secret in Secret Manager, then deploy with:

```bash
gcloud run deploy housika-whatsapp \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --set-secrets INFOBIP_API_KEY=infobip-api-key:latest
```

The Infobip key must remain only in Cloud Run. Grant the Cloud Run service account access to the Infobip Secret Manager secret.

## Integrating the workers

All three workers use `WHATSAPP_SERVICE_URL` for sending; the Admin Worker also calls the media proxy. `/v1/*` requests are restricted by the Housika origin guard; the media proxy does not require a separate worker token. The App and Scheduler do not need an Infobip key.