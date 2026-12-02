/**
 * Sensor confirmation of collections.
 *
 * After a collector marks a bin as collected, the bin's own sensor should
 * confirm it by reporting a low fill level. Until it does, the bin is
 * "awaiting confirmation" and fill alerts are paused so the still-full reading
 * does not immediately re-alert. If the sensor has not confirmed within the
 * timeout, a "Collection not confirmed" alert is raised once.
 *
 * Nothing here needs a database migration: the state is derived from the
 * assignment's status history, where the gateway stores small marker rows.
 * Shared by api.js and index.js so both always apply the same rules.
 */

const EMPTIED_FROM_PERCENT = 75;
const EMPTIED_BELOW_PERCENT = 30;
const NOT_CONFIRMED_ALERT = "COLLECTION_NOT_CONFIRMED";
const SENSOR_PREFIX = "__sensor__:";

// Longest a "confirmed" / "flagged" state is shown on a bin tile.
const CONFIRMED_DISPLAY_MS = 60 * 60 * 1000;
const UNCONFIRMED_DISPLAY_MS = 24 * 60 * 60 * 1000;

function confirmTimeoutMs() {
  const minutes = Number(process.env.CONFIRM_TIMEOUT_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60 * 1000;
}

function sensorMarker(event, details = {}) {
  return SENSOR_PREFIX + JSON.stringify({ event, ...details });
}

function parseSensorMarker(note) {
  if (typeof note !== "string" || !note.startsWith(SENSOR_PREFIX)) return null;

  try {
    const parsed = JSON.parse(note.slice(SENSOR_PREFIX.length));
    return parsed && typeof parsed.event === "string" ? parsed : null;
  } catch {
    return null;
  }
}

const completionInclude = {
  collector: { select: { fullName: true } },
  statusHistory: { orderBy: { changedAt: "asc" } },
};

/** Reduce an assignment's history to CONFIRMED, FLAGGED or AWAITING. */
function summariseCompletion(assignment) {
  const markers = (assignment.statusHistory || [])
    .map((entry) => ({ marker: parseSensorMarker(entry.note), at: entry.changedAt }))
    .filter((item) => item.marker);

  const confirmed = markers.find((m) => m.marker.event === "CONFIRMED");
  const flagged = markers.find((m) => m.marker.event === "FLAGGED");

  return {
    id: assignment.id,
    binId: assignment.binId,
    completedAt: assignment.completedAt,
    collectorName: assignment.collector?.fullName || "the collector",
    state: confirmed ? "CONFIRMED" : flagged ? "FLAGGED" : "AWAITING",
    markerAt: (confirmed || flagged)?.at || null,
  };
}

/** The most recent completed assignment for one bin, or null. */
async function findLatestCompletion(db, binId) {
  const assignment = await db.collectionAssignment.findFirst({
    where: { binId, status: "COMPLETED", completedAt: { not: null } },
    orderBy: { completedAt: "desc" },
    include: completionInclude,
  });

  return assignment ? summariseCompletion(assignment) : null;
}

/** Latest completion for every bin that had one since `since`. */
async function latestCompletionsByBin(db, since) {
  const assignments = await db.collectionAssignment.findMany({
    where: { status: "COMPLETED", completedAt: { gte: since } },
    orderBy: { completedAt: "desc" },
    include: completionInclude,
  });

  const byBin = new Map();

  for (const assignment of assignments) {
    if (!byBin.has(assignment.binId)) {
      byBin.set(assignment.binId, summariseCompletion(assignment));
    }
  }

  return byBin;
}

/**
 * What should happen with a new reading?
 *   NONE    no collection is waiting on this bin: normal alert rules apply
 *   CONFIRM the sensor confirms the collection (fill below the threshold)
 *   FLAG    the timeout passed and the bin still reads full
 *   WAIT    still inside the confirmation window: pause fill alerts
 */
function decideConfirmation({ completion, fillLevel, now = Date.now() }) {
  if (!completion || completion.state !== "AWAITING") return "NONE";

  if (fillLevel < EMPTIED_BELOW_PERCENT) return "CONFIRM";

  const elapsed = now - new Date(completion.completedAt).getTime();
  return elapsed >= confirmTimeoutMs() ? "FLAG" : "WAIT";
}

/** Bin-list view of a completion: what the dashboard tile should show. */
function describeCollection(completion, now = Date.now()) {
  if (!completion) return null;

  const completedMs = new Date(completion.completedAt).getTime();
  const base = {
    assignmentId: completion.id,
    collectorName: completion.collectorName,
    completedAt: completion.completedAt,
  };

  if (completion.state === "CONFIRMED") {
    const at = new Date(completion.markerAt || completion.completedAt).getTime();
    return now - at <= CONFIRMED_DISPLAY_MS ? { ...base, state: "CONFIRMED" } : null;
  }

  if (now - completedMs > UNCONFIRMED_DISPLAY_MS) return null;

  if (completion.state === "FLAGGED") return { ...base, state: "FLAGGED" };

  return {
    ...base,
    state: now - completedMs >= confirmTimeoutMs() ? "OVERDUE" : "AWAITING",
  };
}

module.exports = {
  EMPTIED_FROM_PERCENT,
  EMPTIED_BELOW_PERCENT,
  NOT_CONFIRMED_ALERT,
  SENSOR_PREFIX,
  confirmTimeoutMs,
  sensorMarker,
  parseSensorMarker,
  findLatestCompletion,
  latestCompletionsByBin,
  decideConfirmation,
  describeCollection,
};
