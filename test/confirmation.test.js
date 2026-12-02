const { test } = require("node:test");
const assert = require("node:assert/strict");
const c = require("../confirmation");

const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
const awaiting = (m) => ({ id: "a1", binId: "B", completedAt: minutesAgo(m), collectorName: "Ade", state: "AWAITING", markerAt: null });

test("no completion means normal alert rules", () => {
  assert.equal(c.decideConfirmation({ completion: null, fillLevel: 95 }), "NONE");
});

test("a low reading confirms the collection", () => {
  assert.equal(c.decideConfirmation({ completion: awaiting(1), fillLevel: 12 }), "CONFIRM");
  assert.equal(c.decideConfirmation({ completion: awaiting(1), fillLevel: 29.9 }), "CONFIRM");
});

test("a full reading inside the window waits instead of re-alerting", () => {
  delete process.env.CONFIRM_TIMEOUT_MINUTES;
  assert.equal(c.decideConfirmation({ completion: awaiting(2), fillLevel: 94 }), "WAIT");
  // a half-empty bin is not confirmed either
  assert.equal(c.decideConfirmation({ completion: awaiting(2), fillLevel: 50 }), "WAIT");
});

test("a full reading after the timeout is flagged", () => {
  delete process.env.CONFIRM_TIMEOUT_MINUTES;
  assert.equal(c.decideConfirmation({ completion: awaiting(11), fillLevel: 94 }), "FLAG");
});

test("the timeout is configurable", () => {
  process.env.CONFIRM_TIMEOUT_MINUTES = "1";
  assert.equal(c.decideConfirmation({ completion: awaiting(2), fillLevel: 94 }), "FLAG");
  process.env.CONFIRM_TIMEOUT_MINUTES = "garbage";
  assert.equal(c.confirmTimeoutMs(), 10 * 60000);
  delete process.env.CONFIRM_TIMEOUT_MINUTES;
});

test("confirmed and flagged collections are not decided again", () => {
  for (const state of ["CONFIRMED", "FLAGGED"]) {
    assert.equal(c.decideConfirmation({ completion: { ...awaiting(30), state }, fillLevel: 94 }), "NONE");
  }
});

test("sensor markers round-trip and reject other notes", () => {
  const note = c.sensorMarker("CONFIRMED", { fillLevel: 4 });
  assert.deepEqual(c.parseSensorMarker(note), { event: "CONFIRMED", fillLevel: 4 });
  assert.equal(c.parseSensorMarker("Emptied"), null);
  assert.equal(c.parseSensorMarker(null), null);
  assert.equal(c.parseSensorMarker(c.SENSOR_PREFIX + "{bad"), null);
});

test("describeCollection maps state and age to what the tile shows", () => {
  delete process.env.CONFIRM_TIMEOUT_MINUTES;
  assert.equal(c.describeCollection(null), null);
  assert.equal(c.describeCollection(awaiting(1)).state, "AWAITING");
  assert.equal(c.describeCollection(awaiting(15)).state, "OVERDUE");
  assert.equal(c.describeCollection({ ...awaiting(5), state: "FLAGGED" }).state, "FLAGGED");
  assert.equal(c.describeCollection({ ...awaiting(5), state: "CONFIRMED", markerAt: minutesAgo(5) }).state, "CONFIRMED");
  assert.equal(c.describeCollection({ ...awaiting(500), state: "CONFIRMED", markerAt: minutesAgo(400) }), null, "old confirmations fade");
});
