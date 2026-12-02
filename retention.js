/**
 * Keeps the sensor readings table from growing forever.
 *
 * One bin publishing every 2 seconds writes about 43,000 rows a day, which
 * would fill a small free database within weeks. Readings older than
 * READINGS_RETENTION_DAYS (default 30) are deleted. Set it to 0 to keep
 * everything. Alerts, assignments and their history are never touched.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_EVERY_MS = 6 * 60 * 60 * 1000;

function retentionDays() {
  const raw = process.env.READINGS_RETENTION_DAYS;
  if (raw === undefined || raw === "") return 30;

  const days = Number(raw);
  return Number.isFinite(days) && days >= 0 ? days : 30;
}

async function purgeOldReadings(db, days = retentionDays(), now = Date.now()) {
  if (!days || days <= 0) return 0;

  const cutoff = new Date(now - days * DAY_MS);
  const result = await db.sensorReading.deleteMany({
    where: { receivedAt: { lt: cutoff } },
  });

  return result.count;
}

function startRetentionJob(db, log = console) {
  const days = retentionDays();

  if (days <= 0) {
    log.log("Reading retention is off: all sensor readings are kept.");
    return () => undefined;
  }

  const run = async () => {
    try {
      const removed = await purgeOldReadings(db, days);
      if (removed > 0) {
        log.log(`Retention: removed ${removed} readings older than ${days} days.`);
      }
    } catch (error) {
      log.error("Retention job failed:", error.message);
    }
  };

  log.log(`Reading retention: keeping the last ${days} days.`);

  const first = setTimeout(run, 60 * 1000);
  const repeat = setInterval(run, RUN_EVERY_MS);
  first.unref();
  repeat.unref();

  return () => {
    clearTimeout(first);
    clearInterval(repeat);
  };
}

module.exports = { retentionDays, purgeOldReadings, startRetentionJob };
