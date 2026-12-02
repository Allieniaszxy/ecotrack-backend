/**
 * End-to-end test of sensor confirmation:
 *   MQTT broker -> gateway (index.js) -> API (api.js) -> admin dashboard socket
 *
 * Runs a real in-process MQTT broker and the real gateway and API, against the
 * in-memory database stand-in. Run with:  npm run test:e2e
 */
const Module = require("node:module");
const net = require("node:net");
const path = require("node:path");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

const API_PORT = 4197;
const BROKER_PORT = 18830;
const BASE = `http://localhost:${API_PORT}`;

Object.assign(process.env, {
  JWT_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e",
  SOCKET_GATEWAY_TOKEN: "e2e-gateway-token",
  API_PORT: String(API_PORT),
  DATABASE_URL: "postgresql://unused",
  MQTT_BROKER: `mqtt://localhost:${BROKER_PORT}`,
  MQTT_TOPIC: "ecotrack/demo/+/alaka/telemetry",
  SOCKET_API_URL: BASE,
  AUTO_REGISTER_BINS: "true",
  CONFIRM_TIMEOUT_MINUTES: "0.05", // 3 seconds, so the test can wait it out
});

const stub = require("./prisma-memory-stub");
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === "@prisma/client" ? stub : originalLoad.call(this, request, ...rest);
};

const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mqtt = require("mqtt");
const { io } = require("socket.io-client");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ctx = { events: [] };
let seq = 0;

async function api(method, url, { token, body } = {}) {
  const response = await fetch(BASE + url, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

function publish(binId, fillLevel) {
  seq += 1;
  ctx.mqtt.publish(
    `ecotrack/demo/${binId.toLowerCase()}/alaka/telemetry`,
    JSON.stringify({ binId, distance: 100 - fillLevel, fillLevel, messageId: `${binId}-${seq}-${Date.now()}` }),
    { qos: 1 },
  );
}

// Waits for a matching event. `since` ignores events before that index, so a
// test never passes on an event from an earlier step.
async function waitFor(predicate, label, timeoutMs = 4000, since = 0) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const found = ctx.events.slice(since).find(predicate);
    if (found) return found;
    await sleep(50);
  }
  assert.fail(`Timed out waiting for: ${label}`);
}

const alertsFor = (binId, since = 0) =>
  ctx.events.slice(since).filter((e) => e.name === "bin:alert" && e.data.binId === binId);

/** Registers a collector (directly in the database) and completes an assignment via the API. */
async function completeCollection(binId, collectorId) {
  const collectorToken = jwt.sign({ collectorId, role: "COLLECTOR" }, process.env.JWT_SECRET, { algorithm: "HS256" });
  let r = await api("POST", "/api/assignments", { token: ctx.adminToken, body: { binId, collectorId } });
  assert.equal(r.status, 201);
  const id = r.body.data.id;

  for (const status of ["ACCEPTED", "IN_PROGRESS", "COMPLETED"]) {
    r = await api("PATCH", `/api/collector/assignments/${id}/status`, { token: collectorToken, body: { status } });
    assert.equal(r.status, 200);
  }
  return id;
}

before(async () => {
  const Aedes = require("aedes");
  const broker = new Aedes();
  ctx.brokerServer = net.createServer((client) => broker.handle(client));
  await new Promise((resolve) => ctx.brokerServer.listen(BROKER_PORT, resolve));

  require(path.join(__dirname, "..", "api.js"));
  await sleep(300);
  require(path.join(__dirname, "..", "index.js"));

  const db = stub.holder.client;
  const admin = await db.admin.create({
    data: { fullName: "Root", email: "root@e2e.test", passwordHash: await bcrypt.hash("x", 4), role: "SUPER_ADMIN" },
  });
  ctx.collector = await db.collector.create({
    data: { fullName: "Ade Bello", phone: "08000000001", passwordHash: await bcrypt.hash("x", 4) },
  });
  ctx.adminToken = jwt.sign({ adminId: admin.id, role: "ADMIN", adminRole: "SUPER_ADMIN" }, process.env.JWT_SECRET, { algorithm: "HS256" });

  ctx.socket = io(BASE, { auth: { token: ctx.adminToken }, transports: ["websocket"] });
  await new Promise((resolve, reject) => {
    ctx.socket.on("connect", resolve);
    ctx.socket.on("connect_error", reject);
  });
  ctx.socket.onAny((name, data) => ctx.events.push({ name, data }));

  ctx.mqtt = mqtt.connect(process.env.MQTT_BROKER);
  await new Promise((resolve) => ctx.mqtt.on("connect", resolve));
  await sleep(1500); // let the gateway connect and subscribe
});

after(() => setTimeout(() => process.exit(0), 100).unref());

test("collection is confirmed by the sensor, and normal alerts resume afterwards", async () => {
  publish("BIN-E1", 94);
  await waitFor((e) => e.name === "bin:alert" && e.data.binId === "BIN-E1", "initial critical alert");

  const assignmentId = await completeCollection("BIN-E1", ctx.collector.id);
  await waitFor((e) => e.name === "assignment:updated" && e.data.id === assignmentId && e.data.status === "COMPLETED", "completion pushed to admin");

  // The bin still reads full straight after collection: it must NOT re-alert.
  const mark = ctx.events.length;
  publish("BIN-E1", 94);
  await sleep(600);
  assert.equal(alertsFor("BIN-E1", mark).length, 0, "no new alert while awaiting confirmation");

  let bins = await api("GET", "/api/bins", { token: ctx.adminToken });
  assert.equal(bins.body.data.find((b) => b.binId === "BIN-E1").collection.state, "AWAITING");

  // The sensor drops: collection confirmed.
  publish("BIN-E1", 8);
  const confirmed = await waitFor((e) => e.name === "collection:confirmed" && e.data.binId === "BIN-E1", "collection:confirmed");
  assert.equal(confirmed.data.assignmentId, assignmentId);
  assert.equal(confirmed.data.collectorName, "Ade Bello");
  assert.equal(ctx.events.filter((e) => e.name === "bin:emptied").length, 0, "confirmation replaces the generic emptied event");

  bins = await api("GET", "/api/bins", { token: ctx.adminToken });
  assert.equal(bins.body.data.find((b) => b.binId === "BIN-E1").collection.state, "CONFIRMED");

  const detail = await api("GET", `/api/assignments/${assignmentId}`, { token: ctx.adminToken });
  assert.ok(detail.body.data.statusHistory.some((h) => h.note?.startsWith("__sensor__:") && h.note.includes("CONFIRMED")), "marker recorded on the assignment");

  // Afterwards the bin fills up again: ordinary alerting is back.
  const resumed = ctx.events.length;
  publish("BIN-E1", 95);
  await waitFor(
    (e) => e.name === "bin:alert" && e.data.binId === "BIN-E1" && e.data.alertType === "CRITICAL_FILL",
    "alerts resume after confirmation",
    3000,
    resumed,
  );
});

test("a collection the sensor never confirms is flagged once, then normal alerts resume", async () => {
  publish("BIN-E2", 95);
  await waitFor((e) => e.name === "bin:alert" && e.data.binId === "BIN-E2", "initial critical alert");

  await completeCollection("BIN-E2", ctx.collector.id);

  const mark = ctx.events.length;
  publish("BIN-E2", 95);
  await sleep(600);
  assert.equal(alertsFor("BIN-E2", mark).length, 0, "paused inside the confirmation window");

  await sleep(3000); // let the confirmation window (3 s) pass
  publish("BIN-E2", 95);
  const flagged = await waitFor(
    (e) => e.name === "bin:alert" && e.data.binId === "BIN-E2" && e.data.alertType === "COLLECTION_NOT_CONFIRMED",
    "collection not confirmed alert",
  );
  assert.match(flagged.data.message, /still reads 95%/);
  assert.match(flagged.data.message, /Ade Bello/);

  // Further full readings must not stack more alerts.
  const afterFlag = ctx.events.length;
  publish("BIN-E2", 95);
  publish("BIN-E2", 96);
  await sleep(800);
  assert.equal(alertsFor("BIN-E2", afterFlag).length, 0, "no duplicate alerts while one is open");

  const bins = await api("GET", "/api/bins", { token: ctx.adminToken });
  assert.equal(bins.body.data.find((b) => b.binId === "BIN-E2").collection.state, "FLAGGED");

  // Admin resolves it; a still-full bin then raises an ordinary fill alert again.
  const r = await api("PATCH", `/api/alerts/${flagged.data.id}/resolve`, { token: ctx.adminToken });
  assert.equal(r.status, 200);
  const resolvedAt = ctx.events.length;
  publish("BIN-E2", 96);
  await waitFor(
    (e) => e.name === "bin:alert" && e.data.binId === "BIN-E2" && e.data.alertType === "CRITICAL_FILL",
    "ordinary alert after the flag is resolved",
    3000,
    resolvedAt,
  );
});
