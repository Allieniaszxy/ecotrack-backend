/**
 * Build-time safety check for hosted deployments (Render, Railway, ...).
 *
 * Run as the first step of the build (npm run build:cloud). It reads only the
 * host's real environment variables, never a .env file, and never prints a
 * value. If something that would break the app is wrong, it stops the build
 * with a plain-English explanation instead of an obscure error later.
 *
 * Set SKIP_ENV_CHECK=true to bypass it.
 */
const env = process.env;
const errors = [];
const warnings = [];
const ok = [];

if (env.SKIP_ENV_CHECK === "true") {
  console.log("Environment check skipped (SKIP_ENV_CHECK=true).");
  process.exit(0);
}

const isLocal = (value) => /(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)/i.test(value);

// ---- DATABASE_URL --------------------------------------------------------
const db = env.DATABASE_URL;
if (!db) {
  errors.push("DATABASE_URL is not set. Add it in the host's Environment settings (your Neon connection string).");
} else if (/^\s*["']|["']\s*$/.test(db)) {
  errors.push("DATABASE_URL has quote marks around it. Paste the value WITHOUT quotes.");
} else if (!/^postgres(ql)?:\/\//i.test(db.trim())) {
  errors.push("DATABASE_URL must start with postgresql://");
} else if (isLocal(db)) {
  errors.push(
    "DATABASE_URL points at localhost (your own computer). A hosting server cannot reach it. " +
      "Use your hosted database address, for example the Neon connection string.",
  );
} else {
  ok.push("DATABASE_URL points at a hosted database");
  if (/-pooler\./i.test(db)) {
    warnings.push("DATABASE_URL uses Neon's pooled address (-pooler). Migrations can hang on it. Turn pooling off in Neon's Connect dialog and use the direct address.");
  }
  if (!/sslmode=/i.test(db)) {
    warnings.push("DATABASE_URL has no sslmode setting. Hosted databases usually need ?sslmode=require at the end.");
  }
}

// ---- Secrets -------------------------------------------------------------
if (!env.JWT_SECRET) {
  errors.push("JWT_SECRET is not set. Generate one: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"");
} else if (env.JWT_SECRET.length < 32) {
  errors.push("JWT_SECRET is shorter than 32 characters. Use a long random value (48 random bytes in hex).");
} else {
  ok.push("JWT_SECRET is set");
}

if (!env.SOCKET_GATEWAY_TOKEN) {
  errors.push("SOCKET_GATEWAY_TOKEN is not set. Use a second long random value, different from JWT_SECRET.");
} else {
  ok.push("SOCKET_GATEWAY_TOKEN is set");
  if (env.SOCKET_GATEWAY_TOKEN === env.JWT_SECRET) {
    warnings.push("SOCKET_GATEWAY_TOKEN is the same as JWT_SECRET. Use two different values.");
  }
}

// ---- MQTT ----------------------------------------------------------------
const broker = env.MQTT_BROKER;
if (!broker) {
  errors.push("MQTT_BROKER is not set (for example mqtts://your-cluster.hivemq.cloud:8883, or mqtt://test.mosquitto.org:1883 for a quick demo).");
} else if (!/^(mqtt|mqtts|ws|wss):\/\//i.test(broker.trim())) {
  errors.push("MQTT_BROKER must start with mqtt:// or mqtts://");
} else if (isLocal(broker)) {
  errors.push("MQTT_BROKER points at localhost. Use a broker on the internet.");
} else {
  ok.push("MQTT_BROKER is set");
  if (/test\.mosquitto\.org|broker\.hivemq\.com|broker\.emqx\.io/i.test(broker)) {
    warnings.push("MQTT_BROKER is a public broker: anyone can read and publish to your topic. Fine for a first test; move to a private broker before sharing the system.");
  } else if (!env.MQTT_USERNAME) {
    warnings.push("MQTT_USERNAME is not set. Private brokers normally require a username and password.");
  }
}

if (!env.MQTT_TOPIC) {
  errors.push("MQTT_TOPIC is not set (for example ecotrack/demo/+/alaka/telemetry).");
} else {
  ok.push("MQTT_TOPIC is set");
}

// ---- Website address and proxy ------------------------------------------
if (!env.CLIENT_ORIGIN) {
  warnings.push("CLIENT_ORIGIN is not set. Set it to your Vercel address (https://...vercel.app) or the website will be blocked by CORS.");
} else if (isLocal(env.CLIENT_ORIGIN)) {
  warnings.push("CLIENT_ORIGIN is a localhost address. That is fine for this first deploy, but change it to your Vercel address afterwards.");
} else if (!/^https:\/\//i.test(env.CLIENT_ORIGIN.trim())) {
  warnings.push("CLIENT_ORIGIN should start with https://");
} else {
  ok.push("CLIENT_ORIGIN looks right");
}

if (!env.TRUST_PROXY) {
  warnings.push("TRUST_PROXY is not set. Set it to 1 on a host, or the login limit treats every visitor as one person.");
}

// ---- Variables that should NOT be copied from a laptop -------------------
if (env.SOCKET_API_URL && isLocal(env.SOCKET_API_URL)) {
  console.log("Note: SOCKET_API_URL is set to a localhost address. It is ignored in hosted mode, so you can delete it.");
}
if (env.API_PORT) {
  console.log("Note: API_PORT is set. Hosts supply PORT, so you can delete API_PORT.");
}

// ---- Report --------------------------------------------------------------
console.log("\nEcoTrack environment check");
console.log("--------------------------");
ok.forEach((line) => console.log("  ok       " + line));
warnings.forEach((line) => console.log("  warning  " + line));
errors.forEach((line) => console.log("  ERROR    " + line));

if (errors.length > 0) {
  console.error(
    `\nBuild stopped: ${errors.length} problem${errors.length === 1 ? "" : "s"} to fix in the host's Environment settings. ` +
      "Fix them, save, then deploy again.",
  );
  process.exit(1);
}

console.log("\nEnvironment looks good.\n");
