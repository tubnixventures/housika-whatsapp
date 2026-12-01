# housika-whatsapp

Send-only Infobip WhatsApp gateway on Cloud Run, consumed by `housika-app` and `housika-admin`.

## Why this exists

The Cloudflare Workers call Infobip directly today, and those calls fail in production with `401 Invalid login details` even though the same key works locally. The known causes are all Cloudflare-egress shaped: a stale `INFOBIP_BASE_URL` secret overriding wrangler vars, or — more likely — an IP allowlist on the Infobip API key that blocks Cloudflare's rotating egress IPs. Moving sends to Cloud Run gives the traffic a stable GCP egress path (and the option of a static IP via VPC connector + Cloud NAT if the allowlist must stay).

This service is **send-only**. Inbound webhooks, delivery reports, and the admin inbox stay in the workers untouched.

## API

All `/v1/*` routes require `Origin: https://housika.co.ke` (subdomains allowed, `Referer` accepted as fallback). There is currently no Bearer-token check — any caller asserting a housika.co.ke origin is accepted, so treat this as casual access control, not strong authentication. `GET /health` and `GET /` are public (Cloud Run health checks).

> Dormant Bearer auth lives in `src/auth.ts` + `SERVICE_API_KEYS` in `src/config.ts` and can be re-enabled by adding `serviceAuth` back to the routes in `src/app.ts`.

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness probe |
| `GET /v1/diagnostics` | Masked Infobip config + hints (200 configured, 503 not) |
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

Only one variable. Everything else (base URL, sender, language, service Bearer tokens) is hardcoded in `src/config.ts`.

| Variable | Required | Notes |
|---|---|---|
| `INFOBIP_API_KEY` | yes | Raw key, set as a Cloud Run secret (`App`/`Bearer` prefixes and quotes are tolerated) |
| `PORT` | no | Injected by Cloud Run (default `8080`) |

## Local development

```bash
npm install
INFOBIP_API_KEY=<key> npm run dev   # or export it; tests need no env
npm test                             # unit tests (tsx --test)
```

## Deploy to Cloud Run

```bash
# from this directory; first deploy creates the service
gcloud run deploy housika-whatsapp \
  --source . \
  --region europe-west1 \
  --allow-unauthenticated \
  --set-secrets INFOBIP_API_KEY=infobip-api-key:latest
```

Notes:

- Create the secret first: `echo -n "<key>" | gcloud secrets create infobip-api-key --data-file=-`.
- `--allow-unauthenticated` is correct here: authentication is the hardcoded Bearer token in `src/config.ts`, because Cloudflare Workers can't mint GCP identity tokens.
- Verify after deploy: `curl https://<url>/health` → `{"ok":true}`, then `GET /v1/diagnostics` (with the `Origin` header) to confirm `configured: true` before pointing the workers at it:
  ```bash
  curl -H "Origin: https://housika.co.ke" https://<url>/v1/diagnostics
  ```
- If the Infobip key keeps an **IP allowlist**, Cloud Run's default egress IPs rotate. Either remove the allowlist in the Infobip portal, or attach a Serverless VPC connector with Cloud NAT for a static IP and allowlist that.

## Integrating the workers (later)

`clients/worker-client.ts` is a zero-dependency `fetch` client to copy into each repo (full mapping notes are in its header comment). Each worker then needs one new var:

```bash
WHATSAPP_SERVICE_URL=https://housika-whatsapp-....run.app
```

(The client also sends a Bearer token and the housika.co.ke `Origin`; the token is currently ignored by the service but keep passing it so re-enabling auth later needs no worker changes.)

and its local senders swap to the matching `*ViaService` call. Keep the `INFOBIP_*` vars in the workers for now — the webhooks/inbox still use them.

## Re-enabling Bearer auth (optional)

1. Add `serviceAuth` back to the `/v1` routes in `src/app.ts` alongside `domainGuard`.
2. Give both workers the token from `SERVICE_API_KEYS` in `src/config.ts` as `WHATSAPP_SERVICE_KEY` (the [worker client](clients/worker-client.ts) already sends it).
3. To rotate later: add the new key next to the old one, redeploy, move the workers over, then remove the old key and redeploy.
