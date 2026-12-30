import { scoreAttraction, scoreItinerary } from "./scoring.js";
import { validateItinerary } from "./validator.js";
import { calculateBudget } from "../utils/budgetUtils.js";
import { lookupTravelEstimate } from "../utils/travelUtils.js";
import {
  addDays,
  addMinutes,
  isValidDate,
  isValidTime,
  timeToMinutes,
} from "../utils/dateTimeUtils.js";
import {
  hasValidActivityDuration,
  isAttractionOpen,
  isWithinDailyTimeLimits,
} from "../utils/scheduleUtils.js";

const DEFAULT_SEARCH_LIMITS = Object.freeze({
  beamWidth: 10,
  maxCandidateAttractionsPerExpansion: 10,
  maxSearchExpansions: 5000,
  schedulingGranularityMinutes: 15,
});
// Soft ranking bonus only; it does not impose a minimum number of occupied days.
const DAY_UTILIZATION_BONUS = 0.2;
const ACCESSIBILITY_REQUIREMENTS = [
  "wheelchairAccessible",
  "lowWalkingRequired",
];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidLocation(location) {
  return (
    isRecord(location) &&
    Number.isFinite(location.latitude) &&
    location.latitude >= -90 &&
    location.latitude <= 90 &&
    Number.isFinite(location.longitude) &&
    location.longitude >= -180 &&
    location.longitude <= 180
  );
}

function getTodayInTripTimezone() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function assertPreferences(preferences) {
  if (!isRecord(preferences)) {
    throw new TypeError("preferences must be an object");
  }
  if (
    preferences.city !== "Hyderabad" ||
    !isValidDate(preferences.startDate) ||
    !Number.isInteger(preferences.numberOfDays) ||
    (preferences.numberOfDays !== 2 && preferences.numberOfDays !== 3) ||
    !Number.isInteger(preferences.totalBudget) ||
    preferences.totalBudget <= 0 ||
    !Array.isArray(preferences.interests) ||
    !isValidTime(preferences.dailyStartTime) ||
    !isValidTime(preferences.dailyEndTime) ||
    timeToMinutes(preferences.dailyStartTime) >=
      timeToMinutes(preferences.dailyEndTime) ||
    !isValidLocation(preferences.startLocation) ||
    !isRecord(preferences.accessibilityRequirements) ||
    !Array.isArray(preferences.fixedCommitments) ||
    !["low", "medium", "high"].includes(preferences.crowdTolerance) ||
    typeof preferences.crowdConstraintMandatory !== "boolean" ||
    typeof preferences.weatherConstraintMandatory !== "boolean"
  ) {
    throw new TypeError("preferences do not satisfy the TravelerPreferences schema");
  }
  for (const requirement of ACCESSIBILITY_REQUIREMENTS) {
    if (typeof preferences.accessibilityRequirements[requirement] !== "boolean") {
      throw new TypeError(`accessibilityRequirements.${requirement} must be a boolean`);
    }
  }
  if (preferences.startDate < getTodayInTripTimezone()) {
    throw new RangeError("startDate must not be in the past in Asia/Kolkata");
  }
}

function assertAttractions(attractions) {
  if (!Array.isArray(attractions)) {
    throw new TypeError("context.attractions must be an array");
  }
  const ids = new Set();
  for (const attraction of attractions) {
    if (
      !isRecord(attraction) ||
      typeof attraction.attractionId !== "string" ||
      attraction.attractionId.length === 0 ||
      ids.has(attraction.attractionId) ||
      !Array.isArray(attraction.categories) ||
      !isValidLocation(attraction.location) ||
      !Number.isInteger(attraction.estimatedCost) ||
      attraction.estimatedCost < 0 ||
      !Number.isInteger(attraction.durationMinutes) ||
      attraction.durationMinutes <= 0 ||
      !isRecord(attraction.openingHours) ||
      !isRecord(attraction.accessibility) ||
      !Array.isArray(attraction.weatherSuitability) ||
      typeof attraction.isAvailable !== "boolean"
    ) {
      throw new TypeError("context.attractions contains an invalid attraction");
    }
    ids.add(attraction.attractionId);
  }
}

function getSearchLimits(context) {
  const overrides = context.searchLimits ?? {};
  if (!isRecord(overrides)) {
    throw new TypeError("context.searchLimits must be an object");
  }
  const limits = { ...DEFAULT_SEARCH_LIMITS };
  for (const key of Object.keys(DEFAULT_SEARCH_LIMITS)) {
    if (overrides[key] === undefined) {
      continue;
    }
    const minValue = key === "maxSearchExpansions" ? 0 : 1;
    if (!Number.isSafeInteger(overrides[key]) || overrides[key] < minValue) {
      throw new TypeError(
        `context.searchLimits.${key} must be an integer greater than or equal to ${minValue}`
      );
    }
    limits[key] = overrides[key];
  }
  return limits;
}

function getDates(preferences) {
  return Array.from({ length: preferences.numberOfDays }, (_, index) =>
    addDays(preferences.startDate, index)
  );
}

function createEmptyDays(dates) {
  return dates.map((date, index) => ({
    dayNumber: index + 1,
    date,
    activities: [],
    estimatedActivityCost: 0,
    estimatedTravelCost: 0,
    totalEstimatedCost: 0,
    totalTravelMinutes: 0,
    totalActivityMinutes: 0,
  }));
}

function createCommitmentActivity(commitment) {
  const start = timeToMinutes(commitment.startTime);
  const end = timeToMinutes(commitment.endTime);
  if (start >= end) {
    throw new TypeError(
      `fixed commitment ${commitment.commitmentId} must end after it starts`
    );
  }
  if (!isValidLocation(commitment.location)) {
    throw new TypeError(
      `fixed commitment ${commitment.commitmentId} requires a valid location`
    );
  }
  return {
    activityId: `FIX-${commitment.commitmentId}`,
    type: "commitment",
    attractionId: commitment.attractionId ?? null,
    commitmentId: commitment.commitmentId,
    name: commitment.title,
    location: { ...commitment.location },
    startTime: commitment.startTime,
    endTime: commitment.endTime,
    durationMinutes: end - start,
    estimatedCost: commitment.estimatedCost,
    actualCost: null,
    travelFromPrevious: null,
    status: "upcoming",
    isFixed: true,
    crowdLevel: null,
    crowdSource: null,
    weatherCondition: null,
    weatherSource: "unavailable",
    completedAt: null,
  };
}

function placeFixedCommitments(days, preferences) {
  for (const commitment of preferences.fixedCommitments) {
    if (
      !isRecord(commitment) ||
      typeof commitment.commitmentId !== "string" ||
      typeof commitment.title !== "string" ||
      !isValidDate(commitment.date) ||
      !isValidTime(commitment.startTime) ||
      !isValidTime(commitment.endTime) ||
      !Number.isInteger(commitment.estimatedCost) ||
      commitment.estimatedCost < 0
    ) {
      throw new TypeError("preferences.fixedCommitments contains an invalid commitment");
    }
    const day = days.find((candidate) => candidate.date === commitment.date);
    if (day) {
      day.activities.push(createCommitmentActivity(commitment));
    }
  }
}

function getLocationId(activity) {
  if (typeof activity.attractionId === "string") {
    return activity.attractionId;
  }
  return activity.commitmentId;
}

function sortDayActivities(day) {
  return [...day.activities].sort(
    (left, right) =>
      timeToMinutes(left.startTime) - timeToMinutes(right.startTime) ||
      left.activityId.localeCompare(right.activityId)
  );
}

function buildTravelEstimates(days, travelMatrix) {
  const updatedDays = [];
  for (const day of days) {
    const activities = sortDayActivities(day);
    let previousLocationId = "START";
    const withTravel = [];
    for (const activity of activities) {
      const locationId = getLocationId(activity);
      if (typeof locationId !== "string") {
        return null;
      }
      let estimate;
      try {
        estimate = lookupTravelEstimate({
          travelMatrix,
          fromLocationId: previousLocationId,
          toLocationId: locationId,
        });
      } catch (error) {
        if (error instanceof RangeError) {
          estimate = null;
        } else {
          throw error;
        }
      }
      withTravel.push({
        ...activity,
        travelFromPrevious: estimate ? { ...estimate } : null,
      });
      previousLocationId = locationId;
    }
    updatedDays.push({ ...day, activities: withTravel });
  }
  return updatedDays;
}

function getPointRecord(records, attractionId, date, startTime, type) {
  return records.find((record) => {
    if (
      !isRecord(record) ||
      (type === "crowd" && record.attractionId !== attractionId) ||
      record.date !== date ||
      !isValidTime(record.startTime) ||
      !isValidTime(record.endTime)
    ) {
      return false;
    }
    const start = timeToMinutes(record.startTime);
    const end = timeToMinutes(record.endTime);
    const point = timeToMinutes(startTime);
    return start < end && point >= start && point < end;
  });
}

function createAttractionActivity(attraction, date, startTime, context) {
  const endTime = addMinutes(startTime, attraction.durationMinutes);
  const weather = getPointRecord(
    context.weatherForecast ?? [],
    attraction.attractionId,
    date,
    startTime,
    "weather"
  );
  const crowd = getPointRecord(
    context.crowdEstimates ?? [],
    attraction.attractionId,
    date,
    startTime,
    "crowd"
  );
  const weatherSource =
    weather?.source === "open_meteo"
      ? "forecast"
      : weather?.source === "simulated"
        ? "simulated"
        : "unavailable";

  return {
    activityId: `ACT-${attraction.attractionId}`,
    type: "attraction",
    attractionId: attraction.attractionId,
    commitmentId: null,
    name: attraction.name,
    location: { ...attraction.location },
    startTime,
    endTime,
    durationMinutes: attraction.durationMinutes,
    estimatedCost: attraction.estimatedCost,
    actualCost: null,
    travelFromPrevious: null,
    status: "upcoming",
    isFixed: false,
    crowdLevel: crowd?.crowdLevel ?? null,
    crowdSource: crowd?.source ?? null,
    weatherCondition: weather?.condition ?? null,
    weatherSource,
    completedAt: null,
  };
}

function updateDayTotals(days) {
  return days.map((day) => {
    const activeActivities = day.activities.filter(
      (activity) => activity.status !== "cancelled"
    );
    if (activeActivities.some((activity) => !activity.travelFromPrevious)) {
      return day;
    }
    const estimatedActivityCost = activeActivities.reduce(
      (total, activity) => total + activity.estimatedCost,
      0
    );
    const estimatedTravelCost = activeActivities.reduce(
      (total, activity) => total + activity.travelFromPrevious.estimatedCost,
      0
    );
    const totalTravelMinutes = activeActivities.reduce(
      (total, activity) => total + activity.travelFromPrevious.durationMinutes,
      0
    );
    const totalActivityMinutes = activeActivities.reduce(
      (total, activity) => total + activity.durationMinutes,
      0
    );
    return {
      ...day,
      estimatedActivityCost,
      estimatedTravelCost,
      totalEstimatedCost: estimatedActivityCost + estimatedTravelCost,
      totalTravelMinutes,
      totalActivityMinutes,
    };
  });
}

function createInitialState(dates, preferences, context) {
  const days = createEmptyDays(dates);
  placeFixedCommitments(days, preferences);
  const withTravel = buildTravelEstimates(days, context.travelMatrix ?? {});
  return updateDayTotals(withTravel);
}

function activeAttractionIds(days) {
  return new Set(
    days.flatMap((day) =>
      day.activities
        .filter(
          (activity) =>
            activity.status !== "cancelled" &&
            typeof activity.attractionId === "string"
        )
        .map((activity) => activity.attractionId)
    )
  );
}

function isMandatoryAccessibilitySatisfied(attraction, preferences) {
  return ACCESSIBILITY_REQUIREMENTS.every(
    (requirement) =>
      !preferences.accessibilityRequirements[requirement] ||
      attraction.accessibility?.[requirement] === true
  );
}

function getAttractionCandidates(attractions, preferences, context, usedIds, limits) {
  const ranked = attractions
    .filter(
      (attraction) =>
        attraction.isAvailable &&
        !usedIds.has(attraction.attractionId) &&
        isMandatoryAccessibilitySatisfied(attraction, preferences)
    )
    .map((attraction) => ({
      attraction,
      score: scoreAttraction({
        attraction,
        preferences,
        date: preferences.startDate,
        startTime: preferences.dailyStartTime,
        context,
        previousLocationId: "START",
      }).totalScore,
    }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.attraction.attractionId.localeCompare(right.attraction.attractionId)
    );
  return {
    candidates: ranked
      .slice(0, limits.maxCandidateAttractionsPerExpansion)
      .map(({ attraction }) => attraction),
    limitReached: ranked.length > limits.maxCandidateAttractionsPerExpansion,
  };
}

function createCandidateDays(state, attraction, dayIndex, startTime, context) {
  const targetDay = state[dayIndex];
  const activity = createAttractionActivity(
    attraction,
    targetDay.date,
    startTime,
    context
  );
  const candidateDays = state.map((day, index) =>
    index === dayIndex
      ? { ...day, activities: [...day.activities, activity] }
      : { ...day, activities: [...day.activities] }
  );
  const travelUpdated = buildTravelEstimates(
    candidateDays,
    context.travelMatrix ?? {}
  );
  return updateDayTotals(travelUpdated);
}

function getScheduleStarts(preferences, granularity) {
  const starts = [];
  const dayStart = timeToMinutes(preferences.dailyStartTime);
  const dayEnd = timeToMinutes(preferences.dailyEndTime);
  for (let minute = dayStart; minute <= dayEnd; minute += granularity) {
    starts.push(
      `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
    );
  }
  return starts;
}

function hasRoomForActivity(day, attraction, preferences, startTime) {
  let endTime;
  try {
    endTime = addMinutes(startTime, attraction.durationMinutes);
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
  if (
    !hasValidActivityDuration({
      startTime,
      endTime,
      durationMinutes: attraction.durationMinutes,
    }) ||
    !isWithinDailyTimeLimits({
      startTime,
      endTime,
      dailyStartTime: preferences.dailyStartTime,
      dailyEndTime: preferences.dailyEndTime,
    }) ||
    !isAttractionOpen({
      openingHours: attraction.openingHours,
      date: day.date,
      startTime,
      endTime,
    })
  ) {
    return false;
  }
  return !day.activities.some(
    (activity) =>
      activity.status !== "cancelled" &&
      timeToMinutes(startTime) < timeToMinutes(activity.endTime) &&
      timeToMinutes(activity.startTime) < timeToMinutes(endTime)
  );
}

function getStateSignature(days) {
  return days
    .flatMap((day) =>
      day.activities
        .filter(
          (activity) =>
            activity.type === "attraction" &&
            activity.status !== "cancelled"
        )
        .map(
          (activity) =>
            `${day.dayNumber}:${day.date}:${activity.startTime}:${activity.attractionId}`
        )
    )
    .sort()
    .join("|");
}

function getCandidateScore(days, preferences, context) {
  const itineraryScore = scoreItinerary({
    itinerary: days,
    preferences,
    context,
    mode: "generation",
  }).totalScore;
  const usedDays = days.filter((day) =>
    day.activities.some(
      (activity) =>
        activity.type === "attraction" && activity.status !== "cancelled"
    )
  ).length;
  return itineraryScore + DAY_UTILIZATION_BONUS * (usedDays / days.length);
}

function compareCandidates(left, right) {
  return (
    right.score - left.score ||
    left.signature.localeCompare(right.signature)
  );
}

function createFailure(validation, explanation, searchLimitReached) {
  return {
    isFeasible: false,
    itinerary: [],
    budget: null,
    validation,
    searchLimitReached,
    explanation,
  };
}

function getCandidateResult(days, preferences, context) {
  const validation = validateItinerary({
    itinerary: days,
    preferences,
    context,
  });
  if (!validation.isFeasible) {
    return { validation, result: null };
  }
  const budget = calculateBudget({
    totalBudget: preferences.totalBudget,
    actualSpent: 0,
    itinerary: days,
  });
  return {
    validation,
    result: { itinerary: days, budget, validation },
  };
}

/**
 * Generates a feasible personalized itinerary with bounded beam search.
 * Search-limit keys: beamWidth, maxCandidateAttractionsPerExpansion,
 * maxSearchExpansions, schedulingGranularityMinutes.
 * @param {{preferences: object, context: object}} input
 * @returns {{isFeasible: boolean, itinerary: object[], budget: object|null, validation: object|null, searchLimitReached: boolean, explanation: string}}
 */
export function generateItinerary({ preferences, context }) {
  assertPreferences(preferences);
  if (!isRecord(context)) {
    throw new TypeError("context must be an object");
  }
  assertAttractions(context.attractions);
  const limits = getSearchLimits(context);
  const dates = getDates(preferences);
  const initialDays = createInitialState(dates, preferences, context);
  const initialValidation = validateItinerary({
    itinerary: initialDays,
    preferences,
    context,
  });
  if (!initialValidation.isFeasible) {
    return createFailure(
      initialValidation,
      "Fixed commitments or initial trip constraints are infeasible",
      false
    );
  }

  const scheduleStarts = getScheduleStarts(
    preferences,
    limits.schedulingGranularityMinutes
  );
  let beam = [{ days: initialDays, score: 0, signature: getStateSignature(initialDays) }];
  let best = null;
  let bestFailureValidation = null;
  let searchExpansions = 0;
  let searchLimitReached = false;
  let expansionLimitReached = false;
  let stopSearch = false;

  while (beam.length > 0 && !stopSearch) {
    const nextBySignature = new Map();
    for (const state of beam) {
      const usedIds = activeAttractionIds(state.days);
      const { candidates: attractionCandidates, limitReached } = getAttractionCandidates(
        context.attractions,
        preferences,
        context,
        usedIds,
        limits
      );
      if (limitReached) {
        searchLimitReached = true;
      }

      for (const attraction of attractionCandidates) {
        for (let dayIndex = 0; dayIndex < state.days.length; dayIndex += 1) {
          const day = state.days[dayIndex];
          for (const startTime of scheduleStarts) {
            if (searchExpansions >= limits.maxSearchExpansions) {
              searchLimitReached = true;
              expansionLimitReached = true;
              stopSearch = true;
              break;
            }
            searchExpansions += 1;
            if (!hasRoomForActivity(day, attraction, preferences, startTime)) {
              continue;
            }

            const candidateDays = createCandidateDays(
              state.days,
              attraction,
              dayIndex,
              startTime,
              context
            );
            const { validation, result } = getCandidateResult(
              candidateDays,
              preferences,
              context
            );
            if (!validation.isFeasible) {
              if (
                bestFailureValidation === null ||
                validation.hardViolationCount <
                  bestFailureValidation.hardViolationCount
              ) {
                bestFailureValidation = validation;
              }
              continue;
            }

            const candidate = {
              days: result.itinerary,
              score: getCandidateScore(result.itinerary, preferences, context),
              signature: getStateSignature(result.itinerary),
            };
            const previous = nextBySignature.get(candidate.signature);
            if (!previous || compareCandidates(candidate, previous) < 0) {
              nextBySignature.set(candidate.signature, candidate);
            }
            if (
              candidate.days.some((candidateDay) =>
                candidateDay.activities.some(
                  (activity) => activity.type === "attraction"
                )
              ) &&
              (!best || compareCandidates(candidate, best) < 0)
            ) {
              best = candidate;
            }
          }
          if (stopSearch) {
            break;
          }
        }
        if (stopSearch) {
          break;
        }
      }
      if (stopSearch) {
        break;
      }
    }

    const orderedNext = [...nextBySignature.values()].sort(compareCandidates);
    if (orderedNext.length > limits.beamWidth) {
      searchLimitReached = true;
    }
    beam = orderedNext.slice(0, limits.beamWidth);
  }

  if (!best) {
    const validation = bestFailureValidation;
    return createFailure(
      validation,
      expansionLimitReached
        ? "The configured maximum expansion limit was reached before a feasible meaningful itinerary was found"
        : searchLimitReached
          ? "No feasible meaningful itinerary was found after beam or candidate pruning; the expansion limit was not reached"
          : "No feasible meaningful itinerary was found in the explored candidate schedules",
      searchLimitReached
    );
  }

  const final = getCandidateResult(best.days, preferences, context);
  if (!final.result) {
    return createFailure(
      final.validation,
      "The selected itinerary failed final validation",
      searchLimitReached
    );
  }
  return {
    isFeasible: true,
    itinerary: final.result.itinerary,
    budget: final.result.budget,
    validation: final.result.validation,
    searchLimitReached,
    explanation: expansionLimitReached
      ? "A feasible itinerary was found, but the configured maximum expansion limit was reached; global optimality is not established"
      : searchLimitReached
        ? "A feasible itinerary was found with beam or candidate pruning; the expansion limit was not reached, so global optimality is not established"
        : "A feasible personalized itinerary was found",
  };
}
