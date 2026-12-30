import { lookupTravelEstimate } from "../utils/travelUtils.js";
import { isValidDate, isValidTime, timeToMinutes } from "../utils/dateTimeUtils.js";

// Components are normalized to [0, 1]: interest is matched-interest ratio,
// budget is 1 - estimated activity/travel cost divided by total budget,
// weather is the suitable-condition ratio, crowd is 1 - rank distance / 2,
// travel is 1 - minutes / 120, and popularity is popularityScore / 100.
// Missing optional signals use 0.5. Hard feasibility is evaluated separately.
const SCORING_WEIGHTS = Object.freeze({
  interest: 0.35,
  budget: 0.2,
  weather: 0.15,
  crowd: 0.15,
  travel: 0.1,
  popularity: 0.05,
});

const NEUTRAL_SCORE = 0.5;
const CROWD_RANK = new Map([
  ["low", 0],
  ["medium", 1],
  ["high", 2],
]);
const EMPTY_BREAKDOWN = Object.freeze({
  interestScore: 0,
  weatherScore: 0,
  crowdScore: 0,
  travelScore: 0,
  budgetScore: 0,
});

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function getContextArray(context, name) {
  const value = context[name] ?? [];
  if (!Array.isArray(value)) {
    throw new TypeError(`context.${name} must be an array`);
  }
  return value;
}

function validateAttractionAndPreferences(attraction, preferences, date, startTime) {
  if (
    !isRecord(attraction) ||
    typeof attraction.attractionId !== "string" ||
    !Array.isArray(attraction.categories) ||
    !Number.isInteger(attraction.estimatedCost) ||
    attraction.estimatedCost < 0
  ) {
    throw new TypeError("attraction is missing required scoring fields");
  }
  if (
    !isRecord(preferences) ||
    !Array.isArray(preferences.interests) ||
    !Number.isInteger(preferences.totalBudget) ||
    preferences.totalBudget <= 0 ||
    !CROWD_RANK.has(preferences.crowdTolerance)
  ) {
    throw new TypeError("preferences are missing required scoring fields");
  }
  if (!isValidDate(date)) {
    throw new TypeError("date must be a valid YYYY-MM-DD string");
  }
  if (!isValidTime(startTime)) {
    throw new TypeError("startTime must be a valid HH:mm string");
  }
}

function isPointInInterval(record, date, startTime) {
  if (
    record.date !== date ||
    !isValidTime(record.startTime) ||
    !isValidTime(record.endTime) ||
    timeToMinutes(record.startTime) >= timeToMinutes(record.endTime)
  ) {
    return false;
  }
  const point = timeToMinutes(startTime);
  return (
    point >= timeToMinutes(record.startTime) &&
    point < timeToMinutes(record.endTime)
  );
}

function disruptionAppliesAtPoint(disruption, attractionId, date, startTime) {
  if (!isRecord(disruption) || disruption.status !== "active") {
    return false;
  }
  const activityTargets = disruption.affectedActivityIds ?? [];
  const attractionTargets = disruption.affectedAttractionIds ?? [];
  if (!Array.isArray(activityTargets) || !Array.isArray(attractionTargets)) {
    throw new TypeError("disruption target fields must be arrays");
  }
  if (
    (activityTargets.length > 0 || attractionTargets.length > 0) &&
    !attractionTargets.includes(attractionId)
  ) {
    return false;
  }
  if (disruption.date != null && disruption.date !== date) {
    return false;
  }

  const point = timeToMinutes(startTime);
  const start = disruption.startTime == null
    ? 0
    : timeToMinutes(disruption.startTime);
  const end = disruption.endTime == null
    ? 1440
    : timeToMinutes(disruption.endTime);
  return point >= start && point < end;
}

function getInterestScore(attraction, preferences) {
  const interests = [...new Set(preferences.interests)];
  if (interests.length === 0) {
    return NEUTRAL_SCORE;
  }
  const categories = new Set(attraction.categories);
  const matches = interests.reduce(
    (count, interest) => count + (categories.has(interest) ? 1 : 0),
    0
  );
  return matches / interests.length;
}

function getWeatherScore(attraction, preferences, date, startTime, context) {
  const forecasts = getContextArray(context, "weatherForecast").filter(
    (forecast) =>
      isRecord(forecast) &&
      isPointInInterval(forecast, date, startTime) &&
      typeof forecast.condition === "string" &&
      forecast.condition !== "unknown" &&
      forecast.source !== "unavailable"
  );
  const disruptions = getContextArray(context, "activeDisruptions").filter(
    (disruption) =>
      disruption?.type === "weather" &&
      disruptionAppliesAtPoint(disruption, attraction.attractionId, date, startTime) &&
      typeof disruption.details?.weatherCondition === "string" &&
      disruption.details.weatherCondition !== "unknown"
  );
  const conditions = [
    ...forecasts.map((forecast) => forecast.condition),
    ...disruptions.map((disruption) => disruption.details.weatherCondition),
  ];
  if (conditions.length === 0) {
    return NEUTRAL_SCORE;
  }
  if (!Array.isArray(attraction.weatherSuitability)) {
    return NEUTRAL_SCORE;
  }
  const suitableCount = conditions.reduce(
    (count, condition) =>
      count + (attraction.weatherSuitability.includes(condition) ? 1 : 0),
    0
  );
  return suitableCount / conditions.length;
}

function getCrowdScore(attraction, preferences, date, startTime, context) {
  const estimates = getContextArray(context, "crowdEstimates").filter(
    (estimate) =>
      isRecord(estimate) &&
      estimate.attractionId === attraction.attractionId &&
      isPointInInterval(estimate, date, startTime) &&
      CROWD_RANK.has(estimate.crowdLevel)
  );
  const disruptions = getContextArray(context, "activeDisruptions").filter(
    (disruption) =>
      disruption?.type === "crowd" &&
      disruptionAppliesAtPoint(disruption, attraction.attractionId, date, startTime) &&
      CROWD_RANK.has(disruption.details?.crowdLevel)
  );
  const levels = [
    ...estimates.map((estimate) => estimate.crowdLevel),
    ...disruptions.map((disruption) => disruption.details.crowdLevel),
  ];
  if (levels.length === 0) {
    return NEUTRAL_SCORE;
  }
  const highestCrowd = Math.max(...levels.map((level) => CROWD_RANK.get(level)));
  return 1 - Math.abs(highestCrowd - CROWD_RANK.get(preferences.crowdTolerance)) / 2;
}

function getTravelEstimate(context, previousLocationId, attractionId) {
  const matrix = context.travelMatrix;
  if (
    typeof previousLocationId !== "string" ||
    !isRecord(matrix) ||
    !Object.prototype.hasOwnProperty.call(matrix, previousLocationId) ||
    !isRecord(matrix[previousLocationId]) ||
    !Object.prototype.hasOwnProperty.call(matrix[previousLocationId], attractionId)
  ) {
    return null;
  }
  return lookupTravelEstimate({
    travelMatrix: matrix,
    fromLocationId: previousLocationId,
    toLocationId: attractionId,
  });
}

function scoreAttractionDetails({
  attraction,
  preferences,
  date,
  startTime,
  context,
  previousLocationId,
}) {
  validateAttractionAndPreferences(attraction, preferences, date, startTime);
  if (!isRecord(context)) {
    throw new TypeError("context must be an object");
  }

  const travelEstimate = getTravelEstimate(
    context,
    previousLocationId,
    attraction.attractionId
  );
  const travelCost = travelEstimate?.estimatedCost;
  const travelDuration = travelEstimate?.durationMinutes;
  const breakdown = {
    interestScore: getInterestScore(attraction, preferences),
    weatherScore: getWeatherScore(attraction, preferences, date, startTime, context),
    crowdScore: getCrowdScore(attraction, preferences, date, startTime, context),
    travelScore:
      travelDuration === undefined
        ? NEUTRAL_SCORE
        : clamp(1 - travelDuration / 120),
    budgetScore:
      travelCost === undefined
        ? NEUTRAL_SCORE
        : clamp(
            1 -
              (attraction.estimatedCost + travelCost) /
                preferences.totalBudget
          ),
  };
  let popularityScore = NEUTRAL_SCORE;
  if (attraction.popularityScore != null) {
    if (
      !Number.isFinite(attraction.popularityScore) ||
      attraction.popularityScore < 0 ||
      attraction.popularityScore > 100
    ) {
      throw new TypeError("attraction.popularityScore must be between 0 and 100");
    }
    popularityScore = attraction.popularityScore / 100;
  }
  const totalScore =
    SCORING_WEIGHTS.interest * breakdown.interestScore +
    SCORING_WEIGHTS.budget * breakdown.budgetScore +
    SCORING_WEIGHTS.weather * breakdown.weatherScore +
    SCORING_WEIGHTS.crowd * breakdown.crowdScore +
    SCORING_WEIGHTS.travel * breakdown.travelScore +
    SCORING_WEIGHTS.popularity * popularityScore;

  return { totalScore, breakdown, popularityScore };
}

/**
 * Scores a candidate attraction. Missing optional weather, crowd, or travel data
 * receives a deterministic neutral score of 0.5; feasibility remains the validator's job.
 * The popularity weight contributes to totalScore but is omitted from breakdown to
 * preserve the five-field shape in MODULE_CONTRACT.md.
 * @param {{attraction: object, preferences: object, date: string, startTime: string, context: object, previousLocationId: string}} input
 * @returns {{totalScore: number, breakdown: {interestScore: number, weatherScore: number, crowdScore: number, travelScore: number, budgetScore: number}}}
 */
export function scoreAttraction({
  attraction,
  preferences,
  date,
  startTime,
  context,
  previousLocationId,
}) {
  const { totalScore, breakdown } = scoreAttractionDetails({
    attraction,
    preferences,
    date,
    startTime,
    context,
    previousLocationId,
  });
  return { totalScore, breakdown };
}

/**
 * Scores scheduled attractions by mean normalized quality and applies a smooth
 * non-empty coverage factor of n/(n+1). Both supported modes currently use the
 * same policy; no recovery-specific preservation rule is assumed.
 * @param {{itinerary: object[], preferences: object, context: object, mode: "generation"|"recovery"}} input
 * @returns {{totalScore: number, breakdown: object}}
 */
export function scoreItinerary({ itinerary, preferences, context, mode }) {
  if (!Array.isArray(itinerary)) {
    throw new TypeError("itinerary must be an array");
  }
  if (mode !== "generation" && mode !== "recovery") {
    throw new TypeError("mode must be generation or recovery");
  }
  if (!isRecord(context)) {
    throw new TypeError("context must be an object");
  }

  const scheduled = itinerary
    .flatMap((day) => {
      if (!isRecord(day) || !Array.isArray(day.activities)) {
        throw new TypeError("each itinerary day must contain an activities array");
      }
      return day.activities.map((activity) => ({ day, activity }));
    })
    .sort(
      (left, right) =>
        left.day.dayNumber - right.day.dayNumber ||
        left.day.date.localeCompare(right.day.date) ||
        left.activity.startTime.localeCompare(right.activity.startTime) ||
        left.activity.activityId.localeCompare(right.activity.activityId)
    );

  const attractionEntries = scheduled.filter(
    ({ activity }) =>
      activity.status !== "cancelled" &&
      activity.type === "attraction" &&
      typeof activity.attractionId === "string"
  );
  if (attractionEntries.length === 0) {
    return {
      totalScore: 0,
      breakdown: { ...EMPTY_BREAKDOWN },
    };
  }

  const attractionById = new Map(
    getContextArray(context, "attractions")
      .filter((attraction) => isRecord(attraction))
      .map((attraction) => [attraction.attractionId, attraction])
  );
  const perDayPreviousLocation = new Map();
  const details = [];

  for (const { day, activity } of scheduled) {
    const previousLocationId = perDayPreviousLocation.get(day.dayNumber) ?? "START";
    if (
      activity.status !== "cancelled" &&
      activity.type === "attraction" &&
      typeof activity.attractionId === "string"
    ) {
      const attraction = attractionById.get(activity.attractionId);
      if (!attraction) {
        throw new TypeError(
          `context.attractions is missing ${activity.attractionId}`
        );
      }
      details.push(
        scoreAttractionDetails({
          attraction,
          preferences,
          date: day.date,
          startTime: activity.startTime,
          context,
          previousLocationId,
        })
      );
    }

    if (activity.status !== "cancelled") {
      const locationId =
        typeof activity.attractionId === "string"
          ? activity.attractionId
          : activity.commitmentId;
      if (typeof locationId === "string") {
        perDayPreviousLocation.set(day.dayNumber, locationId);
      }
    }
  }

  const breakdown = {
    interestScore: 0,
    weatherScore: 0,
    crowdScore: 0,
    travelScore: 0,
    budgetScore: 0,
  };
  let popularityScore = 0;
  for (const result of details) {
    for (const key of Object.keys(breakdown)) {
      breakdown[key] += result.breakdown[key] / details.length;
    }
    popularityScore += result.popularityScore / details.length;
  }

  const weightedMean =
    SCORING_WEIGHTS.interest * breakdown.interestScore +
    SCORING_WEIGHTS.budget * breakdown.budgetScore +
    SCORING_WEIGHTS.weather * breakdown.weatherScore +
    SCORING_WEIGHTS.crowd * breakdown.crowdScore +
    SCORING_WEIGHTS.travel * breakdown.travelScore +
    SCORING_WEIGHTS.popularity * popularityScore;
  const coverageFactor = details.length / (details.length + 1);

  return {
    totalScore: weightedMean * coverageFactor,
    breakdown,
  };
}
