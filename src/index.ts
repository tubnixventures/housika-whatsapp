// Cloud Run entrypoint: validates service auth config, then serves.

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { getServiceApiKeys, isPublicTestingMode } from "./config.js";
import { getPort } from "./env.js";

const port = getPort();
getServiceApiKeys(); // Fail fast: an authed service without keys is useless.

if (isPublicTestingMode()) {
  console.warn(
    "[housika-whatsapp] PUBLIC TESTING MODE: Bearer auth and domain guard are DISABLED. Set publicTestingMode to false in src/config.ts before production use."
  );
}

serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`housika-whatsapp listening on port ${info.port}`);
});
