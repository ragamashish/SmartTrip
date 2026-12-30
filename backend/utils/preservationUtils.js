import { isValidDate, isValidTime } from "./dateTimeUtils.js";

const NON_REMAINING_STATUSES = new Set(["completed", "cancelled"]);
const KNOWN_STATUSES = new Set([
  "upcoming",
  "completed",
  "disrupted",
  "cancelled",
]);

function flattenItinerary(itinerary, name) {
  if (!Array.isArray(itinerary)) {
    throw new TypeError(`${name} must be an array of day objects`);
  }

  const flattened = [];
  const seenIds = new Set();
  for (const day of itinerary) {
    if (
      !day ||
      typeof day !== "object" ||
      !Number.isInteger(day.dayNumber) ||
      day.dayNumber < 1 ||
      !isValidDate(day.date) ||
      !Array.isArray(day.activities)
    ) {
      throw new TypeError(`${name} contains an invalid day`);
    }

    for (const activity of day.activities) {
      if (
        !activity ||
        typeof activity !== "object" ||
        typeof activity.activityId !== "string" ||
        activity.activityId.length === 0 ||
        !KNOWN_STATUSES.has(activity.status) ||
        !isValidTime(activity.startTime) ||
        !isValidTime(activity.endTime)
      ) {
        throw new TypeError(`${name} contains an invalid activity`);
      }
      if (seenIds.has(activity.activityId)) {
        throw new TypeError(`${name} contains duplicate activityId ${activity.activityId}`);
      }
      seenIds.add(activity.activityId);
      flattened.push({
        ...activity,
        dayNumber: day.dayNumber,
        date: day.date,
      });
    }
  }

  return flattened;
}

function sameActivityIdentity(original, proposed) {
  return (
    original.activityId === proposed.activityId &&
    original.type === proposed.type &&
    original.attractionId === proposed.attractionId &&
    original.commitmentId === proposed.commitmentId
  );
}

function sameScheduledSlot(original, proposed) {
  return (
    sameActivityIdentity(original, proposed) &&
    original.dayNumber === proposed.dayNumber &&
    original.date === proposed.date &&
    original.startTime === proposed.startTime &&
    original.endTime === proposed.endTime
  );
}

function makeChange(changeType, oldActivity, newActivity, reason) {
  return {
    changeType,
    oldActivityId: oldActivity?.activityId ?? null,
    newActivityId: newActivity?.activityId ?? null,
    oldDayNumber: oldActivity?.dayNumber ?? null,
    newDayNumber: newActivity?.dayNumber ?? null,
    oldStartTime: oldActivity?.startTime ?? null,
    newStartTime: newActivity?.startTime ?? null,
    reason,
  };
}

/**
 * Calculates preservation of unaffected, non-fixed remaining activities.
 * Completed activities and fixed commitments are separate invariants, not part of this ratio.
 * @param {{originalItinerary: object[], proposedItinerary: object[], affectedActivityIds: string[]}} input
 * @returns {{unaffectedActivityCount: number, preservedActivityCount: number, preservationRate: number|null}}
 */
export function calculatePreservation({
  originalItinerary,
  proposedItinerary,
  affectedActivityIds,
}) {
  if (!Array.isArray(affectedActivityIds) ||
      affectedActivityIds.some((id) => typeof id !== "string")) {
    throw new TypeError("affectedActivityIds must be an array of activity ID strings");
  }

  const original = flattenItinerary(originalItinerary, "originalItinerary");
  const proposed = flattenItinerary(proposedItinerary, "proposedItinerary");
  const proposedById = new Map(
    proposed.map((activity) => [activity.activityId, activity])
  );
  const affected = new Set(affectedActivityIds);

  const unaffected = original.filter(
    (activity) =>
      !NON_REMAINING_STATUSES.has(activity.status) &&
      !activity.isFixed &&
      !affected.has(activity.activityId)
  );
  const preservedActivityCount = unaffected.reduce((count, activity) => {
    const candidate = proposedById.get(activity.activityId);
    return count + (
      candidate &&
      !NON_REMAINING_STATUSES.has(candidate.status) &&
      sameScheduledSlot(activity, candidate)
        ? 1
        : 0
    );
  }, 0);

  return {
    unaffectedActivityCount: unaffected.length,
    preservedActivityCount,
    preservationRate:
      unaffected.length === 0
        ? null
        : (preservedActivityCount / unaffected.length) * 100,
  };
}

/**
 * Describes identifiable schedule changes. New IDs are not heuristically paired
 * with removed IDs as replacements; the contracts do not define a matching rule.
 * Unchanged activities produce no Change record.
 * @param {{originalItinerary: object[], proposedItinerary: object[]}} input
 * @returns {Array<{changeType: string, oldActivityId: string|null, newActivityId: string|null, oldDayNumber: number|null, newDayNumber: number|null, oldStartTime: string|null, newStartTime: string|null, reason: string}>}
 */
export function identifyChanges({ originalItinerary, proposedItinerary }) {
  const original = flattenItinerary(originalItinerary, "originalItinerary");
  const proposed = flattenItinerary(proposedItinerary, "proposedItinerary");
  const originalById = new Map(
    original.map((activity) => [activity.activityId, activity])
  );
  const proposedById = new Map(
    proposed.map((activity) => [activity.activityId, activity])
  );
  const changes = [];

  for (const oldActivity of original) {
    if (oldActivity.status === "cancelled") {
      continue;
    }

    const newActivity = proposedById.get(oldActivity.activityId);
    if (!newActivity || newActivity.status === "cancelled") {
      changes.push(
        makeChange(
          "removed",
          oldActivity,
          null,
          "Activity is no longer in the active proposed itinerary"
        )
      );
      continue;
    }

    if (!sameActivityIdentity(oldActivity, newActivity)) {
      throw new TypeError(
        `activityId ${oldActivity.activityId} was reused for a different activity identity`
      );
    }
    if (
      oldActivity.dayNumber !== newActivity.dayNumber ||
      oldActivity.date !== newActivity.date
    ) {
      changes.push(
        makeChange("moved", oldActivity, newActivity, "Activity moved to another day")
      );
    } else if (
      oldActivity.startTime !== newActivity.startTime ||
      oldActivity.endTime !== newActivity.endTime
    ) {
      changes.push(
        makeChange("rescheduled", oldActivity, newActivity, "Activity time changed")
      );
    }
  }

  for (const newActivity of proposed) {
    if (newActivity.status === "cancelled") {
      continue;
    }
    const previousActivity = originalById.get(newActivity.activityId);
    if (previousActivity) {
      if (previousActivity.status === "cancelled") {
        throw new TypeError(
          `cancelled activityId ${newActivity.activityId} cannot be reactivated; use a new activityId`
        );
      }
      continue;
    }
    changes.push(
      makeChange(
        "added",
        null,
        newActivity,
        "Activity added to the proposed itinerary"
      )
    );
  }

  return changes;
}
