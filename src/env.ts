// Central environment parsing for the housika-whatsapp Cloud Run service.
//
// Infobip credentials are intentionally NOT validated here at boot: they are
// analyzed per-request so /v1/diagnostics can report misconfiguration as JSON
// instead of crashing the process.

export function cleanEnvValue(value: unknown): string {
  if (typeof value !== "string") return "";
  let cleaned = value.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

/** Cloud Run injects PORT; default 8080 keeps `docker run` working. */
export function getPort(): number {
  const raw = cleanEnvValue(process.env.PORT) || "8080";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: ${JSON.stringify(raw)}`);
  }
  return port;
}


