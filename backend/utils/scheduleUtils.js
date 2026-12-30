import {
  differenceInMinutes,
  getWeekday,
  timeToMinutes,
} from "./dateTimeUtils.js";

function assertNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
}

function assertNonNegativeNumber(value, name) {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative finite number`);
  }
}

function assertNonEmptyInterval(startTime, endTime, name) {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start >= end) {
    throw new RangeError(`${name} must start before it ends`);
  }
  return { start, end };
}

/**
 * Checks that an attraction visit fits completely inside one opening interval.
 * An empty weekday interval list means the attraction is closed that day.
 * @param {{openingHours: object, date: string, startTime: string, endTime: string}} input
 * @returns {boolean}
 */
export function isAttractionOpen({ openingHours, date, startTime, endTime }) {
  if (!openingHours || typeof openingHours !== "object" || Array.isArray(openingHours)) {
    throw new TypeError("openingHours must be an object");
  }

  const visit = assertNonEmptyInterval(startTime, endTime, "visit");
  const intervals = openingHours[getWeekday(date)];
  if (!Array.isArray(intervals)) {
    throw new TypeError("openingHours must contain an interval array for every weekday");
  }

  const parsedIntervals = intervals.map((interval) => {
    if (!Array.isArray(interval) || interval.length !== 2) {
      throw new TypeError("each opening interval must contain a start and end time");
    }
    return assertNonEmptyInterval(interval[0], interval[1], "opening interval");
  });
  return parsedIntervals.some(
    (opening) => visit.start >= opening.start && visit.end <= opening.end
  );
}

/**
 * Checks whether a non-empty activity interval fits inside daily time boundaries.
 * @param {{startTime: string, endTime: string, dailyStartTime: string, dailyEndTime: string}} input
 * @returns {boolean}
 */
export function isWithinDailyTimeLimits({
  startTime,
  endTime,
  dailyStartTime,
  dailyEndTime,
}) {
  const daily = assertNonEmptyInterval(
    dailyStartTime,
    dailyEndTime,
    "daily time limits"
  );
  const activityStart = timeToMinutes(startTime);
  const activityEnd = timeToMinutes(endTime);
  return (
    activityStart < activityEnd &&
    activityStart >= daily.start &&
    activityEnd <= daily.end
  );
}

/**
 * Checks that an activity's scheduled duration matches its start and end times.
 * @param {{startTime: string, endTime: string, durationMinutes: number}} input
 * @returns {boolean}
 */
export function hasValidActivityDuration({
  startTime,
  endTime,
  durationMinutes,
}) {
  assertNonNegativeInteger(durationMinutes, "durationMinutes");
  if (durationMinutes === 0) {
    return false;
  }
  return differenceInMinutes(startTime, endTime) === durationMinutes;
}

/**
 * Checks that the gap between activities accommodates the directed travel duration.
 * @param {{previousEndTime: string, nextStartTime: string, travelDurationMinutes: number}} input
 * @returns {boolean}
 */
export function hasSufficientTravelTime({
  previousEndTime,
  nextStartTime,
  travelDurationMinutes,
}) {
  assertNonNegativeNumber(travelDurationMinutes, "travelDurationMinutes");
  const availableMinutes = differenceInMinutes(previousEndTime, nextStartTime);
  return availableMinutes >= travelDurationMinutes;
}
