// Cloud Run entrypoint.

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { isPublicTestingMode } from "./config.js";
import { getPort } from "./env.js";

const port = getPort();
if (isPublicTestingMode()) {
  console.warn(
    "[housika-whatsapp] PUBLIC TESTING MODE: domain guard is DISABLED, every request is accepted. Set publicTestingMode to false in src/config.ts."
  );
} else {
  console.log("[housika-whatsapp] domain-only mode: /v1/* requires a housika.co.ke origin.");
}

serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`housika-whatsapp listening on port ${info.port}`);
});
