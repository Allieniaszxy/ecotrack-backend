/**
 * Single-process entry point for hosting.
 *
 * Runs the API (api.js) and the MQTT gateway (index.js) together, so one
 * always-on web service does both jobs. Locally you can still run them as
 * two separate terminals (npm start / npm run start:gateway).
 *
 *   npm run start:cloud
 */
require("dotenv").config();

// Hosts such as Render tell the app which port to use through PORT.
const port = process.env.PORT || process.env.API_PORT || 4000;

// Inside one process the gateway always reaches the API over localhost on
// that same port. Any SOCKET_API_URL copied from a laptop's .env would point
// at the wrong place, so it is deliberately ignored here.
process.env.SOCKET_API_URL = `http://localhost:${port}`;

if (
  process.env.NODE_ENV === "production" &&
  /(localhost|127\.0\.0\.1|\[::1\])/i.test(process.env.DATABASE_URL || "")
) {
  console.error(
    "DATABASE_URL points at localhost, which does not exist on a hosting server.\n" +
      "Set it to your hosted database address (for example Neon) in the host's Environment settings.",
  );
  process.exit(1);
}

require("./api.js");
require("./index.js");
