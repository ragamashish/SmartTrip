import { calculateBudget } from "../utils/budgetUtils.js";
import {
  hasSufficientTravelTime,
  hasValidActivityDuration,
  isAttractionOpen,
  isWithinDailyTimeLimits,
} from "../utils/scheduleUtils.js";
import {
  addDays,
  isValidDate,
  isValidTime,
  timeToMinutes,
  timeIntervalsOverlap,
} from "../utils/dateTimeUtils.js";
import { lookupTravelEstimate } from "../utils/travelUtils.js";

const ACTIVITY_STATUSES = new Set([
  "upcoming",
  "completed",
  "disrupted",
  "cancelled",
]);
const CROWD_RANK = new Map([
  ["low", 0],
  ["medium", 1],
  ["high", 2],
]);
const WEATHER_CONDITIONS = new Set([
  "clear",
  "cloudy",
  "rain",
  "heavy_rain",
  "thunderstorm",
  "extreme_heat",
  "unknown",
]);
const TRAVEL_SOURCES = new Set(["osrm", "estimated"]);
const WEEKDAY_END = 1440;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value, name) {
  if (!isRecord(value)) {
    throw new TypeError(`${name} must be an object`);
  }
}

function requireArray(value, name) {
  if (!Array.isArray(value)) {
    throw new TypeError(`${name} must be an array`);
  }
}

function normalizeItinerary(itinerary, name = "itinerary") {
  requireArray(itinerary, name);
  const flattened = [];
  const dayNumbers = new Set();
  const dates = new Set();
  const activityIds = new Set();

  for (const day of itinerary) {
    if (
      !isRecord(day) ||
      !Number.isInteger(day.dayNumber) ||
      day.dayNumber < 1 ||
      !isValidDate(day.date) ||
      !Array.isArray(day.activities)
    ) {
      throw new TypeError(`${name} contains an invalid day`);
    }
    if (dayNumbers.has(day.dayNumber) || dates.has(day.date)) {
      throw new TypeError(`${name} contains duplicate day numbers or dates`);
    }
    dayNumbers.add(day.dayNumber);
    dates.add(day.date);

    for (const activity of day.activities) {
      if (
        !isRecord(activity) ||
        typeof activity.activityId !== "string" ||
        activity.activityId.length === 0 ||
        !ACTIVITY_STATUSES.has(activity.status) ||
        (activity.type !== "attraction" && activity.type !== "commitment") ||
        !isValidTime(activity.startTime) ||
        !isValidTime(activity.endTime) ||
        timeToMinutes(activity.startTime) >= timeToMinutes(activity.endTime) ||
        !Number.isInteger(activity.durationMinutes) ||
        activity.durationMinutes <= 0 ||
        !activity.location ||
        typeof activity.location !== "object" ||
        (activity.status === "completed" &&
          (!Number.isInteger(activity.actualCost) || activity.actualCost < 0))
      ) {
        throw new TypeError(`${name} contains an invalid activity`);
      }
      if (activityIds.has(activity.activityId)) {
        throw new TypeError(`${name} contains duplicate activityId ${activity.activityId}`);
      }
      if (activity.type === "attraction" && typeof activity.attractionId !== "string") {
        throw new TypeError("attraction activities require an attractionId");
      }
      if (typeof activity.isFixed !== "boolean") {
        throw new TypeError("activity.isFixed must be a boolean");
      }
      activityIds.add(activity.activityId);
      flattened.push({ day, activity });
    }
  }

  return flattened;
}

function getContextArray(context, name) {
  const value = context[name] ?? [];
  requireArray(value, `context.${name}`);
  return value;
}

function buildAttractionMap(attractions) {
  const result = new Map();
  for (const attraction of attractions) {
    if (!isRecord(attraction) || typeof attraction.attractionId !== "string") {
      throw new TypeError("context.attractions contains an invalid attraction");
    }
    if (result.has(attraction.attractionId)) {
      throw new TypeError(
        `context.attractions contains duplicate attractionId ${attraction.attractionId}`
      );
    }
    result.set(attraction.attractionId, attraction);
  }
  return result;
}

function appendViolation(target, code, message, activityIds = [], dayNumbers = []) {
  target.push({
    code,
    constraintType: "hard",
    message,
    activityIds: [...new Set(activityIds)],
    dayNumbers: [...new Set(dayNumbers)],
  });
}

function appendWarning(target, code, message, activityIds = [], dayNumbers = []) {
  target.push({
    code,
    constraintType: "soft",
    message,
    activityIds: [...new Set(activityIds)],
    dayNumbers: [...new Set(dayNumbers)],
  });
}

function createCheckRecorder(violations) {
  let applicableHardConstraints = 0;
  let satisfiedHardConstraints = 0;

  return {
    check(isSatisfied, code, message, activityIds = [], dayNumbers = []) {
      applicableHardConstraints += 1;
      if (isSatisfied) {
        satisfiedHardConstraints += 1;
      } else {
        appendViolation(violations, code, message, activityIds, dayNumbers);
      }
    },
    getCounts() {
      return {
        applicableHardConstraints,
        satisfiedHardConstraints,
      };
    },
  };
}

function getActiveDisruptions(contextDisruptions, currentTrip) {
  const byId = new Map();
  const currentDisruptions = currentTrip?.disruptions ?? [];
  requireArray(currentDisruptions, "context.currentTrip.disruptions");

  for (const disruption of [...contextDisruptions, ...currentDisruptions]) {
    if (!isRecord(disruption)) {
      throw new TypeError("disruption entries must be objects");
    }
    if (!["active", "resolved", "expired"].includes(disruption.status)) {
      throw new TypeError("disruption.status must be active, resolved, or expired");
    }
    if (
      typeof disruption.disruptionId !== "string" ||
      ![
        "weather",
        "crowd",
        "unexpected_expense",
        "attraction_unavailable",
        "accessibility",
      ].includes(disruption.type)
    ) {
      throw new TypeError("disruptions require a valid ID and type");
    }
    byId.set(disruption.disruptionId, disruption);
  }
  return [...byId.values()].filter(
    (disruption) => disruption.status === "active"
  );
}

function getDisruptionInterval(disruption) {
  if (disruption.date === null || disruption.date === undefined) {
    const start = disruption.startTime == null
      ? 0
      : timeToMinutes(disruption.startTime);
    const end = disruption.endTime == null
      ? WEEKDAY_END
      : timeToMinutes(disruption.endTime);
    if (start >= end) {
      throw new TypeError(`disruption ${disruption.disruptionId} has an invalid time interval`);
    }
    return { start, end };
  }

  if (!isValidDate(disruption.date)) {
    throw new TypeError(`disruption ${disruption.disruptionId} has an invalid date`);
  }
  const start = disruption.startTime == null
    ? 0
    : timeToMinutes(disruption.startTime);
  const end = disruption.endTime == null
    ? WEEKDAY_END
    : timeToMinutes(disruption.endTime);
  if (start >= end) {
    throw new TypeError(`disruption ${disruption.disruptionId} has an invalid time interval`);
  }
  return { start, end };
}

function disruptionApplies(disruption, entry) {
  const { activity, day } = entry;
  const affectedActivityIds = disruption.affectedActivityIds ?? [];
  const affectedAttractionIds = disruption.affectedAttractionIds ?? [];
  requireArray(affectedActivityIds, "disruption.affectedActivityIds");
  requireArray(affectedAttractionIds, "disruption.affectedAttractionIds");

  if (
    affectedActivityIds.length > 0 ||
    affectedAttractionIds.length > 0
  ) {
    const targetsActivity = affectedActivityIds.includes(activity.activityId);
    const targetsAttraction =
      typeof activity.attractionId === "string" &&
      affectedAttractionIds.includes(activity.attractionId);
    if (!targetsActivity && !targetsAttraction) {
      return false;
    }
  }

  if (disruption.date !== null && disruption.date !== undefined &&
      disruption.date !== day.date) {
    return false;
  }

  const interval = getDisruptionInterval(disruption);
  const start = timeToMinutes(activity.startTime);
  const end = timeToMinutes(activity.endTime);
  return start < interval.end && interval.start < end;
}

function getApplicableDisruptions(disruptions, entry) {
  return disruptions.filter((disruption) => disruptionApplies(disruption, entry));
}

function getEffectiveAccessibility(attraction, requirement, disruptions) {
  const baseValue = attraction?.accessibility?.[requirement];
  const overrides = disruptions
    .filter((disruption) => disruption.type === "accessibility")
    .map((disruption) => disruption.details?.[requirement])
    .filter((value) => value !== undefined);

  if (overrides.some((value) => value !== null && typeof value !== "boolean")) {
    throw new TypeError(`accessibility disruption ${requirement} must be boolean or null`);
  }
  if (overrides.includes(false)) {
    return false;
  }
  if (overrides.includes(null)) {
    return null;
  }
  if (overrides.includes(true)) {
    return true;
  }
  return baseValue === true || baseValue === false ? baseValue : null;
}

function getTravelEstimateIsValid(activity) {
  const estimate = activity.travelFromPrevious;
  return (
    isRecord(estimate) &&
    Number.isFinite(estimate.durationMinutes) &&
    estimate.durationMinutes >= 0 &&
    Number.isFinite(estimate.distanceKm) &&
    estimate.distanceKm >= 0 &&
    Number.isInteger(estimate.estimatedCost) &&
    estimate.estimatedCost >= 0 &&
    TRAVEL_SOURCES.has(estimate.source)
  );
}

function getActivityLocationId(activity) {
  if (typeof activity.attractionId === "string") {
    return activity.attractionId;
  }
  return activity.commitmentId;
}

function getProgressLocationId(progress, preferences, attractions, referenceEntries) {
  if (locationsMatch(progress.currentLocation, preferences.startLocation)) {
    return "START";
  }
  for (const attraction of attractions) {
    if (locationsMatch(progress.currentLocation, attraction.location)) {
      return attraction.attractionId;
    }
  }
  for (const { activity } of referenceEntries) {
    if (locationsMatch(progress.currentLocation, activity.location)) {
      return getActivityLocationId(activity);
    }
  }
  for (const commitment of preferences.fixedCommitments) {
    if (locationsMatch(progress.currentLocation, commitment.location)) {
      return commitment.commitmentId;
    }
  }
  return "START";
}

function getExpectedTravelOrigin({
  entry,
  entries,
  preferences,
  currentTrip,
  attractions,
  referenceEntries,
}) {
  const dayEntries = entries
    .filter(
      (candidate) =>
        candidate.day.dayNumber === entry.day.dayNumber &&
        candidate.activity.status !== "cancelled"
    )
    .sort(
      (left, right) =>
        timeToMinutes(left.activity.startTime) -
        timeToMinutes(right.activity.startTime)
    );
  const entryIndex = dayEntries.findIndex(
    (candidate) => candidate.activity.activityId === entry.activity.activityId
  );
  const previous = entryIndex > 0 ? dayEntries[entryIndex - 1] : null;
  const progress = currentTrip?.progress;
  if (progress?.currentDate === entry.day.date) {
    if (!isValidTime(progress.currentTime)) {
      throw new TypeError("currentTrip.progress.currentTime must be a valid HH:mm time");
    }
    if (
      !previous ||
      timeToMinutes(progress.currentTime) >=
        timeToMinutes(previous.activity.endTime)
    ) {
      return getProgressLocationId(
        progress,
        preferences,
        attractions,
        referenceEntries
      );
    }
  }
  return previous
    ? getActivityLocationId(previous.activity)
    : "START";
}

function matchesDirectedTravelEstimate(activity, originLocationId, context) {
  const destinationLocationId = getActivityLocationId(activity);
  if (
    !getTravelEstimateIsValid(activity) ||
    typeof originLocationId !== "string" ||
    typeof destinationLocationId !== "string" ||
    !isRecord(context.travelMatrix)
  ) {
    return false;
  }
  let expected;
  try {
    expected = lookupTravelEstimate({
      travelMatrix: context.travelMatrix,
      fromLocationId: originLocationId,
      toLocationId: destinationLocationId,
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
  return (
    activity.travelFromPrevious.durationMinutes === expected.durationMinutes &&
    activity.travelFromPrevious.distanceKm === expected.distanceKm &&
    activity.travelFromPrevious.estimatedCost === expected.estimatedCost &&
    activity.travelFromPrevious.source === expected.source
  );
}

function getBudgetInputsAreValid(entries) {
  return entries
    .filter(({ activity }) =>
      activity.status === "upcoming" || activity.status === "disrupted"
    )
    .every(({ activity }) =>
      Number.isInteger(activity.estimatedCost) &&
      activity.estimatedCost >= 0 &&
      getTravelEstimateIsValid(activity)
    );
}

function getRecordInterval(record, fieldName) {
  if (
    !isRecord(record) ||
    !isValidTime(record.startTime) ||
    !isValidTime(record.endTime) ||
    timeToMinutes(record.startTime) >= timeToMinutes(record.endTime)
  ) {
    throw new TypeError(`${fieldName} contains an invalid time interval`);
  }
  return {
    start: timeToMinutes(record.startTime),
    end: timeToMinutes(record.endTime),
  };
}

function resolveEffectiveSegments(activityStart, activityEnd, segments) {
  const overlapping = segments.filter(
    (segment) => segment.start < activityEnd && activityStart < segment.end
  );
  const boundaries = new Set([activityStart, activityEnd]);
  for (const segment of overlapping) {
    boundaries.add(Math.max(activityStart, segment.start));
    boundaries.add(Math.min(activityEnd, segment.end));
  }
  const sortedBoundaries = [...boundaries].sort((left, right) => left - right);
  const effective = [];
  for (let index = 0; index < sortedBoundaries.length - 1; index += 1) {
    const start = sortedBoundaries[index];
    const end = sortedBoundaries[index + 1];
    const applicable = overlapping
      .filter((segment) => segment.start <= start && segment.end >= end)
      .sort(
        (left, right) =>
          right.priority - left.priority || right.order - left.order
      );
    effective.push({
      ...(applicable[0] ?? { known: false }),
      start,
      end,
    });
  }
  return effective;
}

function getWeatherAssessment(entry, attraction, forecasts, disruptions) {
  const activityStart = timeToMinutes(entry.activity.startTime);
  const activityEnd = timeToMinutes(entry.activity.endTime);
  const segments = [];

  for (const [order, forecast] of forecasts.entries()) {
    if (!isRecord(forecast) || forecast.date !== entry.day.date) {
      continue;
    }
    if (!["open_meteo", "simulated", "unavailable"].includes(forecast.source)) {
      throw new TypeError("weather forecast has an invalid source");
    }
    const interval = getRecordInterval(forecast, "context.weatherForecast");
    if (interval.start < activityEnd && activityStart < interval.end) {
      const condition = forecast.condition;
      const known =
        WEATHER_CONDITIONS.has(condition) &&
        condition !== "unknown" &&
        forecast.source !== "unavailable";
      segments.push({
        ...interval,
        condition,
        priority: known ? 1 : 0,
        order,
        known,
      });
    }
  }

  for (const [order, disruption] of disruptions.entries()) {
    if (disruption.type !== "weather") {
      continue;
    }
    const interval = getDisruptionInterval(disruption);
    const condition = disruption.details?.weatherCondition;
    const known =
      WEATHER_CONDITIONS.has(condition) && condition !== "unknown";
    segments.push({
      ...interval,
      condition,
      priority: known ? 3 : 2,
      order,
      known,
    });
  }

  const suitability = Array.isArray(attraction?.weatherSuitability)
    ? attraction.weatherSuitability
    : null;
  const effective = resolveEffectiveSegments(
    activityStart,
    activityEnd,
    segments
  );
  const available = effective.every((segment) => segment.known);
  return {
    available,
    suitable:
      available &&
      suitability !== null &&
      effective.every((segment) =>
        suitability.includes(segment.condition)
      ),
  };
}

function getCrowdAssessment(entry, attraction, estimates, disruptions) {
  const activityStart = timeToMinutes(entry.activity.startTime);
  const activityEnd = timeToMinutes(entry.activity.endTime);
  const segments = [];

  for (const [order, estimate] of estimates.entries()) {
    if (
      !isRecord(estimate) ||
      estimate.attractionId !== entry.activity.attractionId ||
      estimate.date !== entry.day.date
    ) {
      continue;
    }
    if (estimate.source !== "simulated") {
      throw new TypeError("crowd estimates must use the simulated source");
    }
    const interval = getRecordInterval(estimate, "context.crowdEstimates");
    if (interval.start < activityEnd && activityStart < interval.end) {
      const known = CROWD_RANK.has(estimate.crowdLevel);
      segments.push({
        ...interval,
        crowdLevel: estimate.crowdLevel,
        priority: known ? 1 : 0,
        order,
        known,
      });
    }
  }

  for (const [order, disruption] of disruptions.entries()) {
    if (disruption.type !== "crowd") {
      continue;
    }
    const interval = getDisruptionInterval(disruption);
    const crowdLevel = disruption.details?.crowdLevel;
    const known = CROWD_RANK.has(crowdLevel);
    segments.push({
      ...interval,
      crowdLevel,
      priority: known ? 3 : 2,
      order,
      known,
    });
  }

  const effective = resolveEffectiveSegments(
    activityStart,
    activityEnd,
    segments
  );
  const crowdLevel = effective
    .filter((segment) => segment.known)
    .reduce(
      (highest, segment) =>
        highest === null ||
        CROWD_RANK.get(segment.crowdLevel) > CROWD_RANK.get(highest)
          ? segment.crowdLevel
          : highest,
      null
    );

  return {
    available: effective.every((segment) => segment.known),
    crowdLevel,
    baseCrowdLevel: attraction?.baseCrowdLevel ?? null,
  };
}

function activityIdentityMatches(left, right) {
  return (
    left.activityId === right.activityId &&
    left.type === right.type &&
    left.attractionId === right.attractionId &&
    left.commitmentId === right.commitmentId &&
    left.name === right.name &&
    left.status === right.status &&
    left.isFixed === right.isFixed &&
    left.startTime === right.startTime &&
    left.endTime === right.endTime
  );
}

function locationsMatch(left, right) {
  return (
    left !== null &&
    right !== null &&
    typeof left === "object" &&
    typeof right === "object" &&
    left.latitude === right.latitude &&
    left.longitude === right.longitude
  );
}

function travelEstimatesMatch(left, right) {
  if (left === null || right === null) {
    return left === right;
  }
  return (
    left.durationMinutes === right.durationMinutes &&
    left.distanceKm === right.distanceKm &&
    left.estimatedCost === right.estimatedCost &&
    left.source === right.source
  );
}

function activityPreserved(referenceEntry, candidateEntries, includeActualCost) {
  const candidateEntry = candidateEntries.find(
    ({ activity }) => activity.activityId === referenceEntry.activity.activityId
  );
  if (!candidateEntry) {
    return false;
  }

  const reference = referenceEntry.activity;
  const candidate = candidateEntry.activity;
  const sameSchedule =
    candidateEntry.day.dayNumber === referenceEntry.day.dayNumber &&
    candidateEntry.day.date === referenceEntry.day.date;
  return (
    sameSchedule &&
    activityIdentityMatches(reference, candidate) &&
    reference.durationMinutes === candidate.durationMinutes &&
    reference.estimatedCost === candidate.estimatedCost &&
    locationsMatch(reference.location, candidate.location) &&
    (!includeActualCost ||
      (reference.actualCost === candidate.actualCost &&
        reference.completedAt === candidate.completedAt &&
        travelEstimatesMatch(
          reference.travelFromPrevious,
          candidate.travelFromPrevious
        ) &&
        reference.crowdLevel === candidate.crowdLevel &&
        reference.crowdSource === candidate.crowdSource &&
        reference.weatherCondition === candidate.weatherCondition &&
        reference.weatherSource === candidate.weatherSource))
  );
}

function getFixedCommitmentMatch(commitment, entries) {
  return entries.filter(
    ({ activity }) => activity.commitmentId === commitment.commitmentId
  );
}

function fixedCommitmentMatches(commitment, matches) {
  if (matches.length !== 1) {
    return false;
  }
  const { activity, day } = matches[0];
  return (
    activity.type === "commitment" &&
    activity.isFixed === true &&
    activity.status !== "cancelled" &&
    activity.attractionId === (commitment.attractionId ?? null) &&
    activity.name === commitment.title &&
    day.date === commitment.date &&
    activity.startTime === commitment.startTime &&
    activity.endTime === commitment.endTime &&
    activity.durationMinutes ===
      timeToMinutes(commitment.endTime) - timeToMinutes(commitment.startTime) &&
    activity.estimatedCost === commitment.estimatedCost &&
    locationsMatch(activity.location, commitment.location)
  );
}

function getHistoricalActualExpenseMinimum(referenceEntries, currentTrip) {
  const completedCosts = referenceEntries.reduce(
    (total, { activity }) =>
      activity.status === "completed" ? total + activity.actualCost : total,
    0
  );
  const disruptions = currentTrip?.disruptions ?? [];
  let unexpectedExpenses = 0;
  const countedExpenseIds = new Set();
  for (const disruption of disruptions) {
    if (
      disruption.type !== "unexpected_expense" ||
      countedExpenseIds.has(disruption.disruptionId)
    ) {
      continue;
    }
    countedExpenseIds.add(disruption.disruptionId);
    const amount = disruption.details?.amount;
    if (!Number.isInteger(amount) || amount < 0) {
      throw new TypeError("unexpected expense disruptions require a non-negative integer amount");
    }
    unexpectedExpenses += amount;
  }
  return completedCosts + unexpectedExpenses;
}

/**
 * Validates a complete itinerary using one hard check per applicable constraint
 * instance: one budget check; per-activity applicable checks; per-pair overlap
 * checks; and one check per required fixed/completed activity.
 * @param {{itinerary: object[], preferences: object, context: object, actualSpent?: number}} input
 * @returns {{isFeasible: boolean, applicableHardConstraints: number, satisfiedHardConstraints: number, hardViolationCount: number, constraintSatisfactionRate: number|null, violations: object[], warnings: object[]}}
 */
export function validateItinerary({
  itinerary,
  preferences,
  context,
  actualSpent = 0,
}) {
  requireRecord(preferences, "preferences");
  requireRecord(context, "context");
  if (!Number.isInteger(actualSpent) || actualSpent < 0) {
    throw new TypeError("actualSpent must be a non-negative integer");
  }
  if (
    !isValidDate(preferences.startDate) ||
    !Number.isInteger(preferences.numberOfDays) ||
    (preferences.numberOfDays !== 2 && preferences.numberOfDays !== 3) ||
    !isValidTime(preferences.dailyStartTime) ||
    !isValidTime(preferences.dailyEndTime) ||
    timeToMinutes(preferences.dailyStartTime) >=
      timeToMinutes(preferences.dailyEndTime) ||
    !Number.isInteger(preferences.totalBudget) ||
    preferences.totalBudget <= 0 ||
    !Array.isArray(preferences.interests) ||
    !Array.isArray(preferences.fixedCommitments) ||
    !isRecord(preferences.accessibilityRequirements)
  ) {
    throw new TypeError("preferences are missing valid itinerary constraints");
  }
  for (const property of [
    "wheelchairAccessible",
    "lowWalkingRequired",
  ]) {
    if (typeof preferences.accessibilityRequirements[property] !== "boolean") {
      throw new TypeError(`accessibilityRequirements.${property} must be a boolean`);
    }
  }
  if (
    typeof preferences.weatherConstraintMandatory !== "boolean" ||
    typeof preferences.crowdConstraintMandatory !== "boolean" ||
    !CROWD_RANK.has(preferences.crowdTolerance)
  ) {
    throw new TypeError("preferences contain invalid weather or crowd constraints");
  }

  const entries = normalizeItinerary(itinerary);
  const currentTrip = context.currentTrip ?? null;
  if (currentTrip !== null) {
    requireRecord(currentTrip, "context.currentTrip");
  }
  const progress = currentTrip?.progress ?? null;
  if (progress !== null) {
    requireRecord(progress, "context.currentTrip.progress");
    if (
      !isValidDate(progress.currentDate) ||
      !isValidTime(progress.currentTime) ||
      (progress.currentDayNumber !== undefined &&
        (!Number.isInteger(progress.currentDayNumber) ||
          progress.currentDayNumber < 1))
    ) {
      throw new TypeError("context.currentTrip.progress is invalid");
    }
  }
  const referenceEntries = currentTrip
    ? normalizeItinerary(currentTrip.itinerary, "context.currentTrip.itinerary")
    : [];
  const attractions = getContextArray(context, "attractions");
  const attractionById = buildAttractionMap(attractions);
  const weatherForecast = getContextArray(context, "weatherForecast");
  const crowdEstimates = getContextArray(context, "crowdEstimates");
  const contextDisruptions = getContextArray(context, "activeDisruptions");
  const disruptions = getActiveDisruptions(contextDisruptions, currentTrip);
  const violations = [];
  const warnings = [];
  const checks = createCheckRecorder(violations);
  const expectedTripDates = Array.from(
    { length: preferences.numberOfDays },
    (_, index) => addDays(preferences.startDate, index)
  );
  const tripDaysMatch = itinerary.length === preferences.numberOfDays &&
    itinerary.every(
      (day, index) =>
        day.dayNumber === index + 1 &&
        day.date === expectedTripDates[index]
    );
  checks.check(
    tripDaysMatch,
    "OUTSIDE_DAILY_TIME_LIMIT",
    "Itinerary day numbers and dates must cover the requested consecutive trip dates",
    [],
    itinerary.map((day) => day.dayNumber)
  );
  if (progress !== null && tripDaysMatch) {
    const progressDayNumber = expectedTripDates.indexOf(progress.currentDate) + 1;
    checks.check(
      progressDayNumber >= 1 &&
        progressDayNumber <= preferences.numberOfDays &&
        (progress.currentDayNumber === undefined ||
          progress.currentDayNumber === progressDayNumber),
      "OUTSIDE_DAILY_TIME_LIMIT",
      "Current trip progress must match a day in the requested trip",
      [],
      progress.currentDayNumber === undefined ? [] : [progress.currentDayNumber]
    );
  }
  const activeEntries = entries.filter(
    ({ activity }) =>
      activity.status === "upcoming" || activity.status === "disrupted"
  );
  const matchingAttraction = (entry) =>
    attractionById.get(entry.activity.attractionId);

  const budgetInputsValid = getBudgetInputsAreValid(entries);
  if (budgetInputsValid) {
    const budget = calculateBudget({ totalBudget: preferences.totalBudget, actualSpent, itinerary });
    checks.check(
      budget.projectedTotalCost <= budget.totalBudget,
      "BUDGET_EXCEEDED",
      "Projected trip cost exceeds the total budget"
    );
  } else {
    checks.check(
      false,
      "BUDGET_EXCEEDED",
      "Projected budget cannot be verified because an activity or inbound travel estimate is missing or invalid",
      activeEntries.map(({ activity }) => activity.activityId),
      activeEntries.map(({ day }) => day.dayNumber)
    );
  }

  if (currentTrip) {
    if (currentTrip.budget !== undefined) {
      requireRecord(currentTrip.budget, "context.currentTrip.budget");
    }
    const storedActualSpent = currentTrip.budget?.actualSpent;
    if (
      storedActualSpent !== undefined &&
      (!Number.isInteger(storedActualSpent) || storedActualSpent < 0)
    ) {
      throw new TypeError(
        "context.currentTrip.budget.actualSpent must be a non-negative integer"
      );
    }
    const historicalMinimum = getHistoricalActualExpenseMinimum(
      referenceEntries,
      currentTrip
    );
    if (storedActualSpent !== undefined || historicalMinimum > 0) {
      checks.check(
        actualSpent >= historicalMinimum &&
          (storedActualSpent === undefined || actualSpent === storedActualSpent),
        "BUDGET_EXCEEDED",
        "Actual expenditure must match the latest trip state and include historical expenses"
      );
    }
  }

  for (const entry of activeEntries) {
    const { activity, day } = entry;
    const attraction = matchingAttraction(entry);
    const applicableDisruptions = getApplicableDisruptions(disruptions, entry);
    const activityIds = [activity.activityId];
    const dayNumbers = [day.dayNumber];

    const hasStartedBeforeProgress =
      progress !== null &&
      (day.date < progress.currentDate ||
        (day.date === progress.currentDate &&
          timeToMinutes(activity.startTime) <
            timeToMinutes(progress.currentTime)));
    if (progress !== null) {
      checks.check(
        !hasStartedBeforeProgress,
        "OUTSIDE_DAILY_TIME_LIMIT",
        "An upcoming activity cannot be scheduled before current trip progress",
        activityIds,
        dayNumbers
      );
    }

    checks.check(
      hasValidActivityDuration({
        startTime: activity.startTime,
        endTime: activity.endTime,
        durationMinutes: activity.durationMinutes,
      }),
      "OUTSIDE_DAILY_TIME_LIMIT",
      "Activity duration does not match its scheduled start and end times",
      activityIds,
      dayNumbers
    );
    checks.check(
      isWithinDailyTimeLimits({
        startTime: activity.startTime,
        endTime: activity.endTime,
        dailyStartTime: preferences.dailyStartTime,
        dailyEndTime: preferences.dailyEndTime,
      }),
      "OUTSIDE_DAILY_TIME_LIMIT",
      "Activity falls outside the daily scheduling boundaries",
      activityIds,
      dayNumbers
    );

    if (activity.attractionId !== null && activity.attractionId !== undefined) {
      const unavailableByDisruption = applicableDisruptions.some(
        (disruption) =>
          disruption.type === "attraction_unavailable" &&
          disruption.details?.isAvailable === false
      );
      checks.check(
        attraction?.isAvailable === true && !unavailableByDisruption,
        "ATTRACTION_UNAVAILABLE",
        unavailableByDisruption
          ? "An active disruption marks this attraction unavailable"
          : "Attraction is unavailable or missing from the planning context",
        activityIds,
        dayNumbers
      );

      const openingHoursValid =
        attraction &&
        isRecord(attraction.openingHours) &&
        isAttractionOpen({
          openingHours: attraction.openingHours,
          date: day.date,
          startTime: activity.startTime,
          endTime: activity.endTime,
        });
      checks.check(
        Boolean(openingHoursValid),
        "OUTSIDE_OPENING_HOURS",
        "The complete visit does not fit within verified attraction opening hours",
        activityIds,
        dayNumbers
      );
    }

    for (const requirement of [
      "wheelchairAccessible",
      "lowWalkingRequired",
    ]) {
      if (!preferences.accessibilityRequirements[requirement]) {
        continue;
      }
      const effectiveValue = getEffectiveAccessibility(
        attraction,
        requirement,
        applicableDisruptions
      );
      checks.check(
        effectiveValue === true,
        effectiveValue === null
          ? "ACCESSIBILITY_UNVERIFIED"
          : "ACCESSIBILITY_MISMATCH",
        effectiveValue === null
          ? `Mandatory ${requirement} information is unavailable`
          : `Activity does not meet the mandatory ${requirement} requirement`,
        activityIds,
        dayNumbers
      );
    }

    const travelOriginId = getExpectedTravelOrigin({
      entry,
      entries,
      preferences,
      currentTrip,
      attractions,
      referenceEntries,
    });
    const travelValid = matchesDirectedTravelEstimate(
      activity,
      travelOriginId,
      context
    );
    const orderedDayEntries = entries
      .filter(
        (candidate) =>
          candidate.day.dayNumber === day.dayNumber &&
          candidate.activity.status !== "cancelled"
      )
      .sort(
        (left, right) =>
          timeToMinutes(left.activity.startTime) -
          timeToMinutes(right.activity.startTime)
      );
    const activityIndex = orderedDayEntries.findIndex(
      (candidate) => candidate.activity.activityId === activity.activityId
    );
    const previousEntry = activityIndex > 0
      ? orderedDayEntries[activityIndex - 1]
      : null;
    let departureTime = previousEntry?.activity.endTime;
    if (currentTrip?.progress?.currentDate === day.date) {
      if (!isValidTime(currentTrip.progress.currentTime)) {
        throw new TypeError("currentTrip.progress.currentTime must be a valid HH:mm time");
      }
      if (
        departureTime === undefined ||
        timeToMinutes(currentTrip.progress.currentTime) >
          timeToMinutes(departureTime)
      ) {
        departureTime = currentTrip.progress.currentTime;
      }
    }
    departureTime ??= preferences.dailyStartTime;
    checks.check(
      travelValid &&
        hasSufficientTravelTime({
          previousEndTime: departureTime,
          nextStartTime: activity.startTime,
          travelDurationMinutes: activity.travelFromPrevious.durationMinutes,
        }),
      "INSUFFICIENT_TRAVEL_TIME",
      travelValid
        ? "Available time before the activity is shorter than its directed inbound travel estimate"
        : "A valid inbound travel estimate matching the directed travel matrix is required",
      activityIds,
      dayNumbers
    );

    if (preferences.weatherConstraintMandatory) {
      const weather = getWeatherAssessment(
        entry,
        attraction,
        weatherForecast,
        applicableDisruptions
      );
      checks.check(
        weather.available && weather.suitable,
        !weather.available
          ? "WEATHER_DATA_UNAVAILABLE"
          : "WEATHER_UNSUITABLE",
        !weather.available
          ? "Mandatory weather information is unavailable for the complete activity interval"
          : "Attraction is not suitable for the forecast or active disruption weather",
        activityIds,
        dayNumbers
      );
    } else if (attraction) {
      const weather = getWeatherAssessment(
        entry,
        attraction,
        weatherForecast,
        applicableDisruptions
      );
      if (weather.available && !weather.suitable) {
        appendWarning(
          warnings,
          "WEATHER_UNSUITABLE",
          "Optional weather preference is not met",
          activityIds,
          dayNumbers
        );
      }
    }

    if (preferences.crowdConstraintMandatory) {
      const crowd = getCrowdAssessment(
        entry,
        attraction,
        crowdEstimates,
        applicableDisruptions
      );
      const withinTolerance =
        crowd.available &&
        crowd.crowdLevel !== null &&
        CROWD_RANK.get(crowd.crowdLevel) <=
          CROWD_RANK.get(preferences.crowdTolerance);
      checks.check(
        withinTolerance,
        "CROWD_LIMIT_EXCEEDED",
        crowd.available
          ? "Crowd level exceeds the mandatory tolerance"
          : "Mandatory crowd information is unavailable for the complete activity interval",
        activityIds,
        dayNumbers
      );
    } else {
      const crowd = getCrowdAssessment(
        entry,
        attraction,
        crowdEstimates,
        applicableDisruptions
      );
      if (
        crowd.available &&
        crowd.crowdLevel !== null &&
        CROWD_RANK.get(crowd.crowdLevel) >
          CROWD_RANK.get(preferences.crowdTolerance)
      ) {
        appendWarning(
          warnings,
          "CROWD_LIMIT_EXCEEDED",
          "Optional crowd preference is not met",
          activityIds,
          dayNumbers
        );
      }
    }
  }

  const nonCancelledByDay = new Map();
  for (const entry of entries) {
    if (entry.activity.status === "cancelled") {
      continue;
    }
    const dayEntries = nonCancelledByDay.get(entry.day.dayNumber) ?? [];
    dayEntries.push(entry);
    nonCancelledByDay.set(entry.day.dayNumber, dayEntries);
  }
  for (const dayEntries of nonCancelledByDay.values()) {
    for (let leftIndex = 0; leftIndex < dayEntries.length; leftIndex += 1) {
      for (
        let rightIndex = leftIndex + 1;
        rightIndex < dayEntries.length;
        rightIndex += 1
      ) {
        const left = dayEntries[leftIndex];
        const right = dayEntries[rightIndex];
        const overlaps = timeIntervalsOverlap(
          left.activity.startTime,
          left.activity.endTime,
          right.activity.startTime,
          right.activity.endTime
        );
        checks.check(
          !overlaps,
          "ACTIVITY_OVERLAP",
          "Activities overlap on the same itinerary day",
          [left.activity.activityId, right.activity.activityId],
          [left.day.dayNumber]
        );
      }
    }
  }

  const completedReferenceIds = new Set(
    referenceEntries
      .filter(({ activity }) => activity.status === "completed")
      .map(({ activity }) => activity.activityId)
  );
  const seenAttractions = new Set(
    referenceEntries
      .filter(
        ({ activity }) =>
          activity.status === "completed" &&
          typeof activity.attractionId === "string"
      )
      .map(({ activity }) => activity.attractionId)
  );
  for (const entry of entries) {
    if (
      entry.activity.status === "cancelled" ||
      typeof entry.activity.attractionId !== "string"
    ) {
      continue;
    }
    if (
      entry.activity.status === "completed" &&
      completedReferenceIds.has(entry.activity.activityId)
    ) {
      continue;
    }
    const attractionId = entry.activity.attractionId;
    const duplicate = seenAttractions.has(attractionId);
    checks.check(
      !duplicate,
      "DUPLICATE_ATTRACTION",
      duplicate
        ? "An attraction may only be scheduled once in the remaining itinerary"
        : "Attraction is unique in the remaining itinerary",
      [entry.activity.activityId],
      [entry.day.dayNumber]
    );
    seenAttractions.add(attractionId);
  }

  for (const commitment of preferences.fixedCommitments) {
    if (
      !isRecord(commitment) ||
      typeof commitment.commitmentId !== "string" ||
      !isValidDate(commitment.date) ||
      !isValidTime(commitment.startTime) ||
      !isValidTime(commitment.endTime) ||
      timeToMinutes(commitment.startTime) >= timeToMinutes(commitment.endTime)
    ) {
      throw new TypeError("preferences.fixedCommitments contains an invalid commitment");
    }
    const matches = getFixedCommitmentMatch(commitment, entries);
    const commitmentPreserved = fixedCommitmentMatches(commitment, matches);
    checks.check(
      commitmentPreserved,
      "FIXED_COMMITMENT_CONFLICT",
      matches.length > 1
        ? "A fixed commitment appears more than once"
        : "A fixed commitment is missing, cancelled, or modified",
      matches.map(({ activity }) => activity.activityId),
      matches.map(({ day }) => day.dayNumber)
    );
  }

  if (currentTrip) {
    const completedEntries = referenceEntries.filter(
      ({ activity }) => activity.status === "completed"
    );
    for (const reference of completedEntries) {
      const preserved = activityPreserved(reference, entries, true);
      checks.check(
        preserved,
        "COMPLETED_ACTIVITY_MODIFIED",
        "A completed activity must remain unchanged in the proposed itinerary",
        [reference.activity.activityId],
        [reference.day.dayNumber]
      );
    }

    const fixedEntries = referenceEntries.filter(
      ({ activity }) => activity.isFixed
    );
    for (const reference of fixedEntries) {
      const preserved = activityPreserved(reference, entries, false);
      checks.check(
        preserved,
        "FIXED_COMMITMENT_CONFLICT",
        "A fixed activity must remain on its original day and time",
        [reference.activity.activityId],
        [reference.day.dayNumber]
      );
    }
  }

  for (const entry of entries) {
    if (
      entry.activity.status === "completed" &&
      !completedReferenceIds.has(entry.activity.activityId)
    ) {
      checks.check(
        false,
        "COMPLETED_ACTIVITY_MODIFIED",
        "A completed activity must correspond to an existing completed trip activity",
        [entry.activity.activityId],
        [entry.day.dayNumber]
      );
    }
  }

  const counts = checks.getCounts();
  const hardViolationCount = violations.length;
  return {
    isFeasible: hardViolationCount === 0,
    applicableHardConstraints: counts.applicableHardConstraints,
    satisfiedHardConstraints: counts.satisfiedHardConstraints,
    hardViolationCount,
    constraintSatisfactionRate:
      counts.applicableHardConstraints === 0
        ? null
        : (counts.satisfiedHardConstraints /
            counts.applicableHardConstraints) *
          100,
    violations,
    warnings,
  };
}
