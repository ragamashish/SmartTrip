import { scoreAttraction, scoreItinerary } from "./scoring.js";
import { validateItinerary } from "./validator.js";
import { calculateBudget } from "../utils/budgetUtils.js";
import {
  calculatePreservation,
  identifyChanges,
} from "../utils/preservationUtils.js";
import {
  addMinutes,
  isValidDate,
  isValidTime,
  minutesToTime,
  timeToMinutes,
} from "../utils/dateTimeUtils.js";
import {
  hasValidActivityDuration,
  isAttractionOpen,
  isWithinDailyTimeLimits,
} from "../utils/scheduleUtils.js";
import { lookupTravelEstimate } from "../utils/travelUtils.js";

const RECOVERY_LEVELS = ["local", "same_day", "cross_day"];
const DEFAULT_SEARCH_LIMITS = Object.freeze({
  beamWidth: 10,
  maxCandidateAttractionsPerExpansion: 10,
  maxSearchExpansions: 5000,
  schedulingGranularityMinutes: 15,
});
const ACCESSIBILITY_REQUIREMENTS = [
  "wheelchairAccessible",
  "lowWalkingRequired",
];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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

function getActivityLocationId(activity) {
  return typeof activity.attractionId === "string"
    ? activity.attractionId
    : activity.commitmentId;
}

function locationsMatch(left, right) {
  return (
    isRecord(left) &&
    isRecord(right) &&
    left.latitude === right.latitude &&
    left.longitude === right.longitude
  );
}

function getProgressLocationId(trip, preferences, context) {
  const location = trip.progress?.currentLocation;
  if (!isRecord(location)) {
    return "START";
  }
  if (locationsMatch(location, preferences.startLocation)) {
    return "START";
  }
  for (const attraction of context.attractions ?? []) {
    if (locationsMatch(location, attraction.location)) {
      return attraction.attractionId;
    }
  }
  for (const day of trip.itinerary) {
    for (const activity of day.activities) {
      if (locationsMatch(location, activity.location)) {
        return getActivityLocationId(activity);
      }
    }
  }
  for (const commitment of preferences.fixedCommitments ?? []) {
    if (locationsMatch(location, commitment.location)) {
      return commitment.commitmentId;
    }
  }
  return "START";
}

function mergeDisruptions(context, trip, disruption) {
  const contextDisruptions = context.activeDisruptions ?? [];
  const tripDisruptions = trip.disruptions ?? [];
  if (!Array.isArray(contextDisruptions) || !Array.isArray(tripDisruptions)) {
    throw new TypeError("disruption collections must be arrays");
  }
  const byId = new Map();
  for (const item of [...contextDisruptions, disruption, ...tripDisruptions]) {
    if (
      !isRecord(item) ||
      typeof item.disruptionId !== "string" ||
      !["active", "resolved", "expired"].includes(item.status)
    ) {
      throw new TypeError("disruptions must have an ID and valid status");
    }
    byId.set(item.disruptionId, item);
  }
  return [...byId.values()].filter((item) => item.status === "active");
}

function disruptionOverlapsActivity(disruption, day, activity) {
  const activityIds = disruption.affectedActivityIds ?? [];
  const attractionIds = disruption.affectedAttractionIds ?? [];
  if (!Array.isArray(activityIds) || !Array.isArray(attractionIds)) {
    throw new TypeError("disruption target fields must be arrays");
  }
  if (
    (activityIds.length > 0 || attractionIds.length > 0) &&
    !activityIds.includes(activity.activityId) &&
    !(typeof activity.attractionId === "string" &&
      attractionIds.includes(activity.attractionId))
  ) {
    return false;
  }
  if (
    disruption.date != null &&
    (!isValidDate(disruption.date) || disruption.date !== day.date)
  ) {
    return false;
  }
  const startsAt = disruption.startTime == null
    ? 0
    : timeToMinutes(disruption.startTime);
  const endsAt = disruption.endTime == null
    ? 1440
    : timeToMinutes(disruption.endTime);
  if (startsAt >= endsAt) {
    throw new TypeError("disruption time interval must be non-empty");
  }
  return (
    timeToMinutes(activity.startTime) < endsAt &&
    startsAt < timeToMinutes(activity.endTime)
  );
}

function getAffectedActivityIds(itinerary, activeDisruptions, validation) {
  const affected = new Set(
    validation.violations.flatMap((violation) => violation.activityIds)
  );
  const flexibleActivities = itinerary.flatMap((day) =>
    day.activities
      .filter(
        (activity) =>
          (activity.status === "upcoming" || activity.status === "disrupted") &&
          !activity.isFixed
      )
      .map((activity) => ({ day, activity }))
  );
  for (const disruption of activeDisruptions) {
    if (disruption.type === "unexpected_expense") {
      for (const { activity } of flexibleActivities) {
        affected.add(activity.activityId);
      }
      continue;
    }
    for (const { day, activity } of flexibleActivities) {
      if (disruptionOverlapsActivity(disruption, day, activity)) {
        affected.add(activity.activityId);
      }
    }
  }
  if (
    validation.violations.some(
      (violation) =>
        violation.code === "BUDGET_EXCEEDED" &&
        violation.activityIds.length === 0
    )
  ) {
    for (const { activity } of flexibleActivities) {
      affected.add(activity.activityId);
    }
  }
  return affected;
}

function getFlexibleEntries(trip) {
  return trip.itinerary.flatMap((day, dayIndex) =>
    day.activities
      .filter(
        (activity) =>
          (activity.status === "upcoming" || activity.status === "disrupted") &&
          !activity.isFixed
      )
      .map((activity) => ({ dayIndex, day, activity }))
  );
}

function getScheduleTimes(preferences, granularity, extraTimes = []) {
  const starts = new Set(extraTimes);
  const dailyStart = timeToMinutes(preferences.dailyStartTime);
  const dailyEnd = timeToMinutes(preferences.dailyEndTime);
  for (let minute = dailyStart; minute <= dailyEnd; minute += granularity) {
    starts.add(minutesToTime(minute));
  }
  return [...starts]
    .filter(isValidTime)
    .sort((left, right) => timeToMinutes(left) - timeToMinutes(right));
}

function isAfterProgress(day, startTime, trip) {
  const progress = trip.progress;
  return (
    !progress ||
    day.date > progress.currentDate ||
    (day.date === progress.currentDate &&
      timeToMinutes(startTime) >= timeToMinutes(progress.currentTime))
  );
}

function getActivityEnd(startTime, durationMinutes) {
  try {
    return addMinutes(startTime, durationMinutes);
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

function findPointRecord(records, attractionId, date, startTime) {
  return (records ?? []).find(
    (record) =>
      isRecord(record) &&
      (record.attractionId === undefined ||
        record.attractionId === attractionId) &&
      record.date === date &&
      isValidTime(record.startTime) &&
      isValidTime(record.endTime) &&
      timeToMinutes(record.startTime) <= timeToMinutes(startTime) &&
      timeToMinutes(startTime) < timeToMinutes(record.endTime)
  );
}

function updateAttractionMetadata(activity, attraction, date, startTime, context) {
  const forecast = findPointRecord(
    context.weatherForecast,
    attraction.attractionId,
    date,
    startTime
  );
  const crowd = findPointRecord(
    context.crowdEstimates,
    attraction.attractionId,
    date,
    startTime
  );
  return {
    ...activity,
    crowdLevel: crowd?.crowdLevel ?? null,
    crowdSource: crowd?.source ?? null,
    weatherCondition: forecast?.condition ?? null,
    weatherSource:
      forecast?.source === "open_meteo"
        ? "forecast"
        : forecast?.source === "simulated"
          ? "simulated"
          : "unavailable",
  };
}

function canSchedule(activity, attraction, day, startTime, preferences, trip) {
  const endTime = getActivityEnd(startTime, activity.durationMinutes);
  if (
    endTime === null ||
    !hasValidActivityDuration({
      startTime,
      endTime,
      durationMinutes: activity.durationMinutes,
    }) ||
    !isWithinDailyTimeLimits({
      startTime,
      endTime,
      dailyStartTime: preferences.dailyStartTime,
      dailyEndTime: preferences.dailyEndTime,
    }) ||
    !isAfterProgress(day, startTime, trip)
  ) {
    return false;
  }
  return (
    !attraction ||
    isAttractionOpen({
      openingHours: attraction.openingHours,
      date: day.date,
      startTime,
      endTime,
    })
  );
}

function createReplacementId(sourceActivityId, attractionId, reservedIds) {
  const base = `REC-${sourceActivityId}-${attractionId}`;
  let replacementId = base;
  let suffix = 1;
  while (reservedIds.has(replacementId)) {
    replacementId = `${base}-${suffix}`;
    suffix += 1;
  }
  return replacementId;
}

function createReplacementActivity(
  attraction,
  replacementId,
  date,
  startTime,
  context
) {
  const endTime = addMinutes(startTime, attraction.durationMinutes);
  const replacement = {
    activityId: replacementId,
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
    crowdLevel: null,
    crowdSource: null,
    weatherCondition: null,
    weatherSource: "unavailable",
    completedAt: null,
  };
  return updateAttractionMetadata(replacement, attraction, date, startTime, context);
}

function createRescheduledActivity(source, attraction, day, startTime, context) {
  const endTime = addMinutes(startTime, source.durationMinutes);
  const scheduled = {
    ...source,
    startTime,
    endTime,
    travelFromPrevious: null,
  };
  return attraction
    ? updateAttractionMetadata(scheduled, attraction, day.date, startTime, context)
    : scheduled;
}

function getAttractionOptions({
  source,
  date,
  startTime,
  preferences,
  context,
  limits,
}) {
  const candidates = (context.attractions ?? [])
    .filter(
      (attraction) =>
        isRecord(attraction) &&
        attraction.attractionId !== source.attractionId &&
        attraction.isAvailable === true &&
        ACCESSIBILITY_REQUIREMENTS.every(
          (requirement) =>
            !preferences.accessibilityRequirements[requirement] ||
            attraction.accessibility?.[requirement] === true
        )
    )
    .map((attraction) => ({
      attraction,
      score: scoreAttraction({
        attraction,
        preferences,
        date,
        startTime,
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
    candidates: candidates
      .slice(0, limits.maxCandidateAttractionsPerExpansion)
      .map(({ attraction }) => attraction),
    pruned: candidates.length > limits.maxCandidateAttractionsPerExpansion,
  };
}

function getVariableOptions({
  variable,
  level,
  days,
  preferences,
  trip,
  context,
  limits,
  disruption,
  reservedIds,
}) {
  const { activity: source, dayIndex: sourceDayIndex } = variable;
  const dayIndexes =
    level === "cross_day"
      ? days
          .map((day, index) => index)
          .filter((index) => days[index].date >= (trip.progress?.currentDate ?? days[0].date))
      : [sourceDayIndex];
  const sourceDay = days[sourceDayIndex];
  const extraTimes = dayIndexes.includes(sourceDayIndex)
    ? [source.startTime]
    : [];
  const times = getScheduleTimes(
    preferences,
    limits.schedulingGranularityMinutes,
    level === "local" ? [source.startTime] : extraTimes
  );
  const options = [];
  let pruned = false;
  const sourceAttraction = source.attractionId
    ? context.attractions.find(
        (attraction) => attraction.attractionId === source.attractionId
      )
    : null;

  for (const dayIndex of dayIndexes) {
    const day = days[dayIndex];
    if (level !== "cross_day" && day.date !== sourceDay.date) {
      continue;
    }
    const dayTimes =
      level === "local"
        ? [source.startTime]
        : times;
    for (const startTime of dayTimes) {
      if (!canSchedule(source, sourceAttraction, day, startTime, preferences, trip)) {
        continue;
      }
      const rescheduled = createRescheduledActivity(
        source,
        sourceAttraction,
        day,
        startTime,
        context
      );
      options.push({
        activity: rescheduled,
        dayIndex,
        sourceActivityId: source.activityId,
        kind:
          dayIndex === sourceDayIndex && startTime === source.startTime
            ? "retained"
            : "rescheduled",
      });

      if (source.type !== "attraction") {
        continue;
      }
      const { candidates, pruned: candidatePruned } = getAttractionOptions({
        source,
        date: day.date,
        startTime,
        preferences,
        context,
        limits,
      });
      pruned ||= candidatePruned;
      for (const attraction of candidates) {
        if (
          !canSchedule(
            {
              ...source,
              durationMinutes: attraction.durationMinutes,
            },
            attraction,
            day,
            startTime,
            preferences,
            trip
          )
        ) {
          continue;
        }
        options.push({
          activity: createReplacementActivity(
            attraction,
            createReplacementId(
              source.activityId,
              attraction.attractionId,
              reservedIds
            ),
            day.date,
            startTime,
            context
          ),
          dayIndex,
          sourceActivityId: source.activityId,
          replacementFor: source.activityId,
          kind: "replaced",
        });
      }
    }
  }

  const allowRemoval = level === "cross_day";
  if (allowRemoval) {
    options.push({
      activity: null,
      dayIndex: sourceDayIndex,
      sourceActivityId: source.activityId,
      kind: "removed",
    });
  }
  const unique = new Map();
  for (const option of options) {
    const identity = option.activity
      ? `${option.dayIndex}|${option.activity.activityId}|${option.activity.startTime}|${option.activity.endTime}`
      : `${option.dayIndex}|remove|${source.activityId}`;
    unique.set(identity, option);
  }
  return { options: [...unique.values()], pruned };
}

function createDaysFromItems(days, items) {
  return days.map((day, dayIndex) => ({
    ...day,
    activities: items
      .filter((item) => item.dayIndex === dayIndex)
      .map((item) => item.activity)
      .sort(
        (left, right) =>
          timeToMinutes(left.startTime) - timeToMinutes(right.startTime) ||
          left.activityId.localeCompare(right.activityId)
      ),
  }));
}

function hasConflict(option, selected) {
  if (!option.activity) {
    return false;
  }
  const activity = option.activity;
  for (const item of selected) {
    if (item.activity.status === "cancelled") {
      continue;
    }
    if (
      typeof activity.attractionId === "string" &&
      activity.attractionId === item.activity.attractionId
    ) {
      return true;
    }
    if (
      option.dayIndex === item.dayIndex &&
      timeToMinutes(activity.startTime) <
        timeToMinutes(item.activity.endTime) &&
      timeToMinutes(item.activity.startTime) <
        timeToMinutes(activity.endTime)
    ) {
      return true;
    }
  }
  return false;
}

function itemSignature(items) {
  return items
    .map(
      ({ dayIndex, activity }) =>
        `${dayIndex}:${activity.startTime}:${activity.activityId}:${activity.status}`
    )
    .sort()
    .join("|");
}

function buildPartialDays(days, items) {
  return createDaysFromItems(days, items).map((day) => ({
    dayNumber: day.dayNumber,
    date: day.date,
    activities: day.activities,
  }));
}

function countPreservedUnaffected(originalEntries, selected, affectedIds) {
  let count = 0;
  for (const entry of originalEntries) {
    if (
      affectedIds.has(entry.activity.activityId) ||
      entry.activity.isFixed ||
      entry.activity.status === "completed" ||
      entry.activity.status === "cancelled"
    ) {
      continue;
    }
    const found = selected.some(
      (item) =>
        item.activity.activityId === entry.activity.activityId &&
        item.dayIndex === entry.dayIndex &&
        item.activity.startTime === entry.activity.startTime &&
        item.activity.endTime === entry.activity.endTime
    );
    if (found) {
      count += 1;
    }
  }
  return count;
}

function getCoverageCount(items) {
  return items.filter(
    ({ activity }) =>
      !activity.isFixed &&
      (activity.status === "upcoming" || activity.status === "disrupted")
  ).length;
}

function comparePartialStates(left, right) {
  return (
    left.assignedViolationCount - right.assignedViolationCount ||
    right.preservationPotential - left.preservationPotential ||
    right.coveragePotential - left.coveragePotential ||
    right.score - left.score ||
    left.signature.localeCompare(right.signature)
  );
}

function activityForProgress(trip, preferences, context) {
  return getProgressLocationId(trip, preferences, context);
}

function recalculateItinerary(days, items, trip, preferences, context) {
  const candidateDays = createDaysFromItems(days, items);
  const progress = trip.progress;
  const progressOrigin = activityForProgress(trip, preferences, context);
  return candidateDays.map((day) => {
    let previousLocationId = "START";
    let previousEndTime = null;
    const activities = [];
    for (const activity of day.activities) {
      if (activity.status === "cancelled") {
        activities.push(activity);
        continue;
      }
      if (
        activity.status === "completed" ||
        activity.status === "upcoming" ||
        activity.status === "disrupted"
      ) {
        let updated = activity;
        if (activity.status === "upcoming" || activity.status === "disrupted") {
          const progressOverridesPrevious =
            progress?.currentDate === day.date &&
            (previousEndTime === null ||
              timeToMinutes(progress.currentTime) >=
                timeToMinutes(previousEndTime));
          const fromLocationId = progressOverridesPrevious
            ? progressOrigin
            : previousLocationId;
          let estimate = null;
          if (isRecord(context.travelMatrix)) {
            try {
              estimate = lookupTravelEstimate({
                travelMatrix: context.travelMatrix,
                fromLocationId,
                toLocationId: getActivityLocationId(activity),
              });
            } catch (error) {
              if (!(error instanceof RangeError)) {
                throw error;
              }
            }
          }
          updated = {
            ...activity,
            travelFromPrevious: estimate ? { ...estimate } : null,
          };
        }
        activities.push(updated);
        previousLocationId = getActivityLocationId(activity);
        previousEndTime = activity.endTime;
      } else {
        activities.push(activity);
      }
    }

    const remaining = activities.filter(
      (activity) =>
        activity.status === "upcoming" || activity.status === "disrupted"
    );
    const estimatedActivityCost = remaining.reduce(
      (total, activity) => total + activity.estimatedCost,
      0
    );
    const estimatedTravelCost = remaining.reduce(
      (total, activity) =>
        total + (activity.travelFromPrevious?.estimatedCost ?? 0),
      0
    );
    return {
      ...day,
      activities,
      estimatedActivityCost,
      estimatedTravelCost,
      totalEstimatedCost: estimatedActivityCost + estimatedTravelCost,
      totalTravelMinutes: remaining.reduce(
        (total, activity) =>
          total + (activity.travelFromPrevious?.durationMinutes ?? 0),
        0
      ),
      totalActivityMinutes: remaining.reduce(
        (total, activity) => total + activity.durationMinutes,
        0
      ),
    };
  });
}

function getCandidateRank(candidate, originalItinerary, affectedIds, preferences, context) {
  const preservation = calculatePreservation({
    originalItinerary,
    proposedItinerary: candidate.itinerary,
    affectedActivityIds: [...affectedIds],
  });
  return {
    ...candidate,
    preservationRate: preservation.preservationRate,
    preservedCount: preservation.preservedActivityCount,
    coverage: getCoverageCount(
      candidate.itinerary.flatMap((day, dayIndex) =>
        day.activities.map((activity) => ({ dayIndex, activity }))
      )
    ),
    score: scoreItinerary({
      itinerary: candidate.itinerary,
      preferences,
      context,
      mode: "recovery",
    }).totalScore,
    signature: candidate.itinerary
      .flatMap((day) =>
        day.activities.map(
          (activity) =>
            `${day.dayNumber}:${activity.startTime}:${activity.activityId}`
        )
      )
      .sort()
      .join("|"),
  };
}

function addActivitiesToRestoreCoverage({
  candidate,
  trip,
  affectedIds,
  preferences,
  context,
  limits,
}) {
  const originalCoverage = getCoverageCount(
    trip.itinerary.flatMap((day, dayIndex) =>
      day.activities.map((activity) => ({ dayIndex, activity }))
    )
  );
  let best = candidate;
  let expansions = 0;
  let searchLimitReached = false;
  const reservedIds = new Set(
    trip.itinerary.flatMap((day) =>
      day.activities.map((activity) => activity.activityId)
    )
  );

  while (best.coverage < originalCoverage) {
    let bestAddition = null;
    const existing = best.itinerary.flatMap((day, dayIndex) =>
      day.activities.map((activity) => ({ dayIndex, activity }))
    );
    const visitedAttractions = new Set(
      existing
        .map(({ activity }) => activity.attractionId)
        .filter((attractionId) => typeof attractionId === "string")
    );

    for (let dayIndex = 0; dayIndex < best.itinerary.length; dayIndex += 1) {
      const day = best.itinerary[dayIndex];
      if (day.date < (trip.progress?.currentDate ?? best.itinerary[0].date)) {
        continue;
      }
      for (const startTime of getScheduleTimes(
        preferences,
        limits.schedulingGranularityMinutes
      )) {
        const options = (context.attractions ?? [])
          .filter(
            (attraction) =>
              isRecord(attraction) &&
              attraction.isAvailable === true &&
              !visitedAttractions.has(attraction.attractionId) &&
              ACCESSIBILITY_REQUIREMENTS.every(
                (requirement) =>
                  !preferences.accessibilityRequirements[requirement] ||
                  attraction.accessibility?.[requirement] === true
              )
          )
          .map((attraction) => ({
            attraction,
            score: scoreAttraction({
              attraction,
              preferences,
              date: day.date,
              startTime,
              context,
              previousLocationId: "START",
            }).totalScore,
          }))
          .sort(
            (left, right) =>
              right.score - left.score ||
              left.attraction.attractionId.localeCompare(
                right.attraction.attractionId
              )
          );
        if (options.length > limits.maxCandidateAttractionsPerExpansion) {
          searchLimitReached = true;
        }

        for (const { attraction } of options.slice(
          0,
          limits.maxCandidateAttractionsPerExpansion
        )) {
          if (expansions >= limits.maxSearchExpansions) {
            searchLimitReached = true;
            return {
              candidate: bestAddition ?? best,
              searchLimitReached,
            };
          }
          expansions += 1;
          const activity = {
            activityId: createReplacementId(
              "ADD",
              `${attraction.attractionId}-${day.date}-${startTime.replace(":", "")}`,
              reservedIds
            ),
            attractionId: attraction.attractionId,
            durationMinutes: attraction.durationMinutes,
          };
          if (
            !canSchedule(
              activity,
              attraction,
              day,
              startTime,
              preferences,
              trip
            )
          ) {
            continue;
          }
          const newActivity = createReplacementActivity(
            attraction,
            activity.activityId,
            day.date,
            startTime,
            context
          );
          const option = { activity: newActivity, dayIndex };
          if (hasConflict(option, existing)) {
            continue;
          }
          const itineraryItems = [
            ...existing,
            { dayIndex, activity: newActivity },
          ];
          const proposedItinerary = recalculateItinerary(
            best.itinerary,
            itineraryItems,
            trip,
            preferences,
            context
          );
          const validation = validateItinerary({
            itinerary: proposedItinerary,
            preferences,
            context,
            actualSpent: trip.budget.actualSpent,
          });
          if (!validation.isFeasible) {
            continue;
          }
          const ranked = getCandidateRank(
            {
              ...best,
              itinerary: proposedItinerary,
              validation,
            },
            trip.itinerary,
            affectedIds,
            preferences,
            context
          );
          if (
            !bestAddition ||
            compareFinalCandidates(ranked, bestAddition) < 0
          ) {
            bestAddition = ranked;
          }
        }
      }
    }
    if (!bestAddition) {
      break;
    }
    const addedActivity = bestAddition.itinerary
      .flatMap((day) => day.activities)
      .find(
        (activity) =>
          !reservedIds.has(activity.activityId) &&
          !best.itinerary.some((day) =>
            day.activities.some(
              (existingActivity) =>
                existingActivity.activityId === activity.activityId
            )
          )
      );
    if (addedActivity) {
      reservedIds.add(addedActivity.activityId);
    }
    best = bestAddition;
  }

  return { candidate: best, searchLimitReached };
}

function compareFinalCandidates(left, right) {
  return (
    (right.preservationRate ?? 100) - (left.preservationRate ?? 100) ||
    right.coverage - left.coverage ||
    right.score - left.score ||
    left.signature.localeCompare(right.signature)
  );
}

function createChange(changeType, oldActivity, oldDay, newActivity, newDay, reason) {
  return {
    changeType,
    oldActivityId: oldActivity.activityId,
    newActivityId: newActivity.activityId,
    oldDayNumber: oldDay.dayNumber,
    newDayNumber: newDay.dayNumber,
    oldStartTime: oldActivity.startTime,
    newStartTime: newActivity.startTime,
    reason,
  };
}

function getChanges(originalItinerary, proposedItinerary, replacements, disruption) {
  const changes = identifyChanges({
    originalItinerary,
    proposedItinerary,
  });
  const replacedOldIds = new Set(replacements.keys());
  const replacedNewIds = new Set(replacements.values());
  const ordinaryChanges = changes.filter(
    (change) =>
      !(change.changeType === "removed" && replacedOldIds.has(change.oldActivityId)) &&
      !(change.changeType === "added" && replacedNewIds.has(change.newActivityId))
  );
  const oldActivities = new Map(
    originalItinerary.flatMap((day) =>
      day.activities.map((activity) => [
        activity.activityId,
        { activity, day },
      ])
    )
  );
  const newActivities = new Map(
    proposedItinerary.flatMap((day) =>
      day.activities.map((activity) => [
        activity.activityId,
        { activity, day },
      ])
    )
  );
  const replacementChanges = [...replacements].map(([oldId, newId]) => {
    const old = oldActivities.get(oldId);
    const replacement = newActivities.get(newId);
    return createChange(
      "replaced",
      old.activity,
      old.day,
      replacement.activity,
      replacement.day,
      `Replaced after ${disruption.type} disruption`
    );
  });
  return [...ordinaryChanges, ...replacementChanges];
}

function searchLevel({
  level,
  trip,
  disruption,
  preferences,
  limits,
  affectedIds,
  validationContext,
}) {
  const originalItinerary = trip.itinerary;
  const originalEntries = originalItinerary.flatMap((day, dayIndex) =>
    day.activities.map((activity) => ({ dayIndex, day, activity }))
  );
  const flexibleEntries = getFlexibleEntries(trip);
  const affectedDays = new Set(
    flexibleEntries
      .filter(({ activity }) => affectedIds.has(activity.activityId))
      .map(({ day }) => day.dayNumber)
  );
  let variables;
  if (level === "local") {
    variables = flexibleEntries.filter(({ activity }) =>
      affectedIds.has(activity.activityId)
    );
  } else if (level === "same_day") {
    variables = flexibleEntries.filter(({ day }) =>
      affectedDays.has(day.dayNumber)
    );
  } else {
    variables = flexibleEntries;
  }
  variables.sort(
    (left, right) =>
      Number(affectedIds.has(right.activity.activityId)) -
        Number(affectedIds.has(left.activity.activityId)) ||
      left.day.date.localeCompare(right.day.date) ||
      timeToMinutes(left.activity.startTime) -
        timeToMinutes(right.activity.startTime) ||
      left.activity.activityId.localeCompare(right.activity.activityId)
  );
  if (variables.length === 0) {
    return {
      candidate: null,
      validation: null,
      searchLimitReached: false,
      expansionLimitReached: false,
    };
  }

  const variableIds = new Set(
    variables.map(({ activity }) => activity.activityId)
  );
  const locked = originalEntries
    .filter(({ activity }) => !variableIds.has(activity.activityId))
    .map(({ dayIndex, activity }) => ({
      dayIndex,
      activity: { ...activity },
    }));
  const reservedIds = new Set(
    originalEntries.map(({ activity }) => activity.activityId)
  );
  const variableOptions = variables.map((variable) =>
    getVariableOptions({
      variable,
      level,
      days: originalItinerary,
      preferences,
      trip,
      context: validationContext,
      limits,
      disruption,
      reservedIds,
    })
  );
  let searchLimitReached = variableOptions.some((entry) => entry.pruned);
  let expansionLimitReached = false;
  let expansions = 0;
  let bestCandidate = null;
  let bestFailureValidation = null;
  let beam = [{
    selected: locked,
    replacements: new Map(),
    assignedActivityIds: [],
  }];

  for (let variableIndex = 0; variableIndex < variables.length; variableIndex += 1) {
    const nextStates = new Map();
    const options = variableOptions[variableIndex].options;
    for (const state of beam) {
      for (const option of options) {
        if (expansions >= limits.maxSearchExpansions) {
          searchLimitReached = true;
          expansionLimitReached = true;
          break;
        }
        expansions += 1;
        if (hasConflict(option, state.selected)) {
          continue;
        }
        const selected = option.activity
          ? [...state.selected, {
              dayIndex: option.dayIndex,
              activity: option.activity,
            }]
          : state.selected;
        const replacements = new Map(state.replacements);
        if (option.replacementFor) {
          replacements.set(
            option.replacementFor,
            option.activity.activityId
          );
        }
        nextStates.set(itemSignature(selected), {
          selected,
          replacements,
          assignedActivityIds: [
            ...state.assignedActivityIds,
            option.sourceActivityId,
            ...(option.activity ? [option.activity.activityId] : []),
          ],
        });
      }
      if (expansionLimitReached) {
        break;
      }
    }
    if (nextStates.size === 0) {
      beam = [];
      break;
    }

    const remainingUnaffected = variables
      .slice(variableIndex + 1)
      .filter(({ activity }) => !affectedIds.has(activity.activityId)).length;
    const remainingActivities = variables.length - variableIndex - 1;
    beam = [...nextStates.values()]
      .map((state) => {
        const partialDays = buildPartialDays(
          originalItinerary,
          state.selected
        );
        const remainingOriginals = variables
          .slice(variableIndex + 1)
          .map(({ dayIndex, activity }) => ({ dayIndex, activity }));
        const provisionalItinerary = recalculateItinerary(
          originalItinerary,
          [...state.selected, ...remainingOriginals],
          trip,
          preferences,
          validationContext
        );
        const provisionalValidation = validateItinerary({
          itinerary: provisionalItinerary,
          preferences,
          context: validationContext,
          actualSpent: trip.budget.actualSpent,
        });
        const assignedIds = new Set(state.assignedActivityIds);
        return {
          ...state,
          assignedViolationCount: provisionalValidation.violations.filter(
            (violation) =>
              violation.activityIds.length === 0 ||
              violation.activityIds.some((activityId) =>
                assignedIds.has(activityId)
              )
          ).length,
          preservationPotential:
            countPreservedUnaffected(
              originalEntries,
              state.selected,
              affectedIds
            ) + remainingUnaffected,
          coveragePotential:
            getCoverageCount(state.selected) + remainingActivities,
          score: scoreItinerary({
            itinerary: partialDays,
            preferences,
            context: validationContext,
            mode: "recovery",
          }).totalScore,
          signature: itemSignature(state.selected),
        };
      })
      .sort(comparePartialStates);
    if (beam.length > limits.beamWidth) {
      searchLimitReached = true;
      beam = beam.slice(0, limits.beamWidth);
    }
    if (expansionLimitReached) {
      break;
    }
  }

  if (!expansionLimitReached && beam.length > 0) {
    for (const state of beam) {
      const candidateItinerary = recalculateItinerary(
        originalItinerary,
        state.selected,
        trip,
        preferences,
        validationContext
      );
      const validation = validateItinerary({
        itinerary: candidateItinerary,
        preferences,
        context: validationContext,
        actualSpent: trip.budget.actualSpent,
      });
      if (!validation.isFeasible) {
        if (
          !bestFailureValidation ||
          validation.hardViolationCount < bestFailureValidation.hardViolationCount
        ) {
          bestFailureValidation = validation;
        }
        continue;
      }
      const candidate = getCandidateRank(
        {
          itinerary: candidateItinerary,
          replacements: state.replacements,
          validation,
        },
        originalItinerary,
        affectedIds,
        preferences,
        validationContext
      );
      if (
        !bestCandidate ||
        compareFinalCandidates(candidate, bestCandidate) < 0
      ) {
        bestCandidate = candidate;
      }
    }
  }

  return {
    candidate: bestCandidate,
    validation: bestFailureValidation,
    searchLimitReached,
    expansionLimitReached,
  };
}

function createSuccessResult({
  candidate,
  trip,
  disruption,
  affectedIds,
  attemptedLevels,
  replanningTimeMs,
  searchLimitReached,
}) {
  const changes = getChanges(
    trip.itinerary,
    candidate.itinerary,
    candidate.replacements,
    disruption
  );
  const preservation = calculatePreservation({
    originalItinerary: trip.itinerary,
    proposedItinerary: candidate.itinerary,
    affectedActivityIds: [...affectedIds],
  });
  const proposedBudget = calculateBudget({
    totalBudget: trip.preferences.totalBudget,
    actualSpent: trip.budget.actualSpent,
    itinerary: candidate.itinerary,
  });
  return {
    recoveryLevel: candidate.recoveryLevel,
    isFeasible: true,
    proposedItinerary: candidate.itinerary,
    proposedBudget,
    validation: candidate.validation,
    changes,
    preservationRate: preservation.preservationRate,
    replanningTimeMs,
    attemptedLevels,
    searchLimitReached,
    explanation: searchLimitReached
      ? `Feasible ${candidate.recoveryLevel} recovery found within bounded search; global optimality is not established`
      : `Feasible ${candidate.recoveryLevel} recovery found`,
  };
}

/**
 * Attempts local, same-day, then cross-day recovery without mutating trip state.
 * Search defaults: beamWidth 10, maxCandidateAttractionsPerExpansion 10,
 * maxSearchExpansions 5000, schedulingGranularityMinutes 15.
 * @param {{trip: object, disruption: object, context: object}} input
 * @returns {{recoveryLevel: "local"|"same_day"|"cross_day"|"none", isFeasible: boolean, proposedItinerary: object[], proposedBudget: object|null, validation: object|null, changes: object[], preservationRate: number|null, replanningTimeMs: number, attemptedLevels: string[], searchLimitReached: boolean, explanation: string}}
 */
export function recoverItinerary({ trip, disruption, context }) {
  const startedAt = Date.now();
  if (!isRecord(trip) || !isRecord(trip.preferences) || !Array.isArray(trip.itinerary)) {
    throw new TypeError("trip must contain preferences and itinerary");
  }
  if (!isRecord(trip.budget) || !Number.isInteger(trip.budget.actualSpent) ||
      trip.budget.actualSpent < 0) {
    throw new TypeError("trip.budget.actualSpent must be a non-negative integer");
  }
  if (!isRecord(disruption) || !isRecord(context)) {
    throw new TypeError("disruption and context must be objects");
  }
  if (
    typeof disruption.disruptionId !== "string" ||
    !["weather", "crowd", "unexpected_expense", "attraction_unavailable", "accessibility"]
      .includes(disruption.type) ||
    !["active", "resolved", "expired"].includes(disruption.status)
  ) {
    throw new TypeError("disruption must have a valid ID, type, and status");
  }
  const limits = getSearchLimits(context);
  const mergedDisruptions = mergeDisruptions(context, trip, disruption);
  const validationContext = {
    ...context,
    activeDisruptions: [...(context.activeDisruptions ?? []), disruption],
    currentTrip: trip,
  };
  const initialValidation = validateItinerary({
    itinerary: trip.itinerary,
    preferences: trip.preferences,
    context: validationContext,
    actualSpent: trip.budget.actualSpent,
  });
  const affectedIds = getAffectedActivityIds(
    trip.itinerary,
    mergedDisruptions,
    initialValidation
  );
  const elapsed = () => Math.max(0, Date.now() - startedAt);

  if (initialValidation.isFeasible) {
    const preservation = calculatePreservation({
      originalItinerary: trip.itinerary,
      proposedItinerary: trip.itinerary,
      affectedActivityIds: [...affectedIds],
    });
    return {
      recoveryLevel: "local",
      isFeasible: true,
      proposedItinerary: trip.itinerary,
      proposedBudget: calculateBudget({
        totalBudget: trip.preferences.totalBudget,
        actualSpent: trip.budget.actualSpent,
        itinerary: trip.itinerary,
      }),
      validation: initialValidation,
      changes: [],
      preservationRate: preservation.preservationRate,
      replanningTimeMs: elapsed(),
      attemptedLevels: [],
      searchLimitReached: false,
      explanation: "No recovery required; the latest itinerary remains feasible",
    };
  }

  const attemptedLevels = [];
  let searchLimitReached = false;
  let bestValidation = initialValidation;
  for (const level of RECOVERY_LEVELS) {
    attemptedLevels.push(level);
    const result = searchLevel({
      level,
      trip,
      disruption,
      preferences: trip.preferences,
      limits,
      affectedIds,
      validationContext,
    });
    searchLimitReached ||= result.searchLimitReached;
    if (
      result.validation &&
      result.validation.hardViolationCount < bestValidation.hardViolationCount
    ) {
      bestValidation = result.validation;
    }
    if (result.candidate) {
      result.candidate.recoveryLevel = level;
      const coverageRecovery =
        level === "cross_day"
          ? addActivitiesToRestoreCoverage({
              candidate: result.candidate,
              trip,
              affectedIds,
              preferences: trip.preferences,
              context: validationContext,
              limits,
            })
          : { candidate: result.candidate, searchLimitReached: false };
      return createSuccessResult({
        candidate: coverageRecovery.candidate,
        trip,
        disruption,
        affectedIds,
        attemptedLevels,
        replanningTimeMs: elapsed(),
        searchLimitReached:
          searchLimitReached || coverageRecovery.searchLimitReached,
      });
    }
  }

  return {
    recoveryLevel: "none",
    isFeasible: false,
    proposedItinerary: [],
    proposedBudget: null,
    validation: bestValidation,
    changes: [],
    preservationRate: null,
    replanningTimeMs: elapsed(),
    attemptedLevels,
    searchLimitReached,
    explanation: searchLimitReached
      ? "No feasible recovery was found within the bounded search; mathematical infeasibility is not established"
      : "No feasible recovery was found at local, same-day, or cross-day levels",
  };
}
