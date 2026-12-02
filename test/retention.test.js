const { test } = require("node:test");
const assert = require("node:assert/strict");
const stub = require("./prisma-memory-stub");
const { purgeOldReadings, retentionDays } = require("../retention");

const daysAgo = (d) => new Date(Date.now() - d * 24 * 60 * 60 * 1000);

test("old readings are deleted and recent ones are kept", async () => {
  const db = new stub.PrismaClient();
  const rows = db.__tables.sensorReading || (db.__tables.sensorReading = []);
  rows.push(
    { id: "old1", binId: "B", receivedAt: daysAgo(45) },
    { id: "old2", binId: "B", receivedAt: daysAgo(31) },
    { id: "new1", binId: "B", receivedAt: daysAgo(29) },
    { id: "new2", binId: "B", receivedAt: daysAgo(0) },
  );

  assert.equal(await purgeOldReadings(db, 30), 2);
  assert.deepEqual(db.__tables.sensorReading.map((r) => r.id), ["new1", "new2"]);
});

test("zero days means keep everything", async () => {
  const db = new stub.PrismaClient();
  const before = db.__tables.sensorReading.length;
  assert.equal(await purgeOldReadings(db, 0), 0);
  assert.equal(db.__tables.sensorReading.length, before);
});

test("the setting defaults to 30 days and ignores bad values", () => {
  delete process.env.READINGS_RETENTION_DAYS;
  assert.equal(retentionDays(), 30);
  process.env.READINGS_RETENTION_DAYS = "7";
  assert.equal(retentionDays(), 7);
  process.env.READINGS_RETENTION_DAYS = "0";
  assert.equal(retentionDays(), 0);
  process.env.READINGS_RETENTION_DAYS = "soon";
  assert.equal(retentionDays(), 30);
  delete process.env.READINGS_RETENTION_DAYS;
});
