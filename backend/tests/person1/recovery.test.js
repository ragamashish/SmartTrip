import test from "node:test";
import assert from "node:assert/strict";

import { recoverItinerary } from "../../algorithms/recovery.js";
import { timeToMinutes } from "../../utils/dateTimeUtils.js";
import {
  createActivity,
  createContext,
  createDay,
  createDisruption,
  createPreferences,
  createRecoveryTrip,
  createValidItinerary,
} from "./recoveryFixtures.js";

function findActivity(itinerary, activityId) {
  return itinerary
    .flatMap((day) => day.activities)
    .find((activity) => activity.activityId === activityId);
}

function tripWithAffectedAttraction(context, preferences, overrides = {}) {
  const source = createActivity(context.attractions[0]);
  return createRecoveryTrip({
    context,
    preferences,
    itinerary: [
      createDay(1, [source]),
      createDay(2, []),
    ],
    ...overrides,
  });
}

test("performs a local weather replacement with explicit mapping and preservation", () => {
  const context = createContext();
  const preferences = createPreferences({ weatherConstraintMandatory: true });
  const unaffected = createActivity(context.attractions[2], {
    activityId: "ACT-HYD003-D2",
  });
  const itinerary = [
    createDay(1, [createActivity(context.attractions[0])]),
    createDay(2, [unaffected]),
  ];
  const disruption = createDisruption("weather", {
    details: { weatherCondition: "heavy_rain" },
  });
  const trip = createRecoveryTrip({
    context,
    preferences,
    itinerary,
    disruptions: [disruption],
  });
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true, JSON.stringify(result.validation?.violations));
  assert.equal(result.recoveryLevel, "local");
  assert.deepEqual(result.attemptedLevels, ["local"]);
  assert.deepEqual(
    result.changes.map((change) => change.changeType),
    ["replaced"]
  );
  assert.equal(result.changes[0].oldActivityId, "ACT-HYD001");
  assert.equal(result.changes[0].newActivityId, "REC-ACT-HYD001-HYD002");
  assert.equal(findActivity(result.proposedItinerary, "ACT-HYD003-D2").startTime, "10:00");
  assert.equal(result.preservationRate, 100);
  assert.equal(result.validation.isFeasible, true);
  assert.equal(
    result.proposedItinerary[0].activities[0].travelFromPrevious.durationMinutes,
    context.travelMatrix.START.HYD002.durationMinutes
  );
});

test("locally repairs crowd and accessibility disruptions", () => {
  const scenarios = [
    {
      type: "crowd",
      details: { crowdLevel: "high" },
      preferences: {
        crowdTolerance: "low",
        crowdConstraintMandatory: true,
      },
    },
    {
      type: "accessibility",
      details: { wheelchairAccessible: false },
      preferences: {
        accessibilityRequirements: {
          wheelchairAccessible: true,
          lowWalkingRequired: false,
        },
      },
    },
  ];
  for (const scenario of scenarios) {
    const context = createContext();
    const preferences = createPreferences(scenario.preferences);
    if (scenario.type === "crowd") {
      context.crowdEstimates = context.crowdEstimates.map((estimate) =>
        estimate.attractionId === "HYD001" && estimate.date === "2099-01-10"
          ? { ...estimate, crowdLevel: "high" }
          : estimate
      );
    }
    const disruption = createDisruption(scenario.type, {
      details: scenario.details,
    });
    const trip = tripWithAffectedAttraction(context, preferences, {
      disruptions: [disruption],
    });
    const result = recoverItinerary({ trip, disruption, context });
    assert.equal(result.isFeasible, true, scenario.type);
    assert.equal(result.recoveryLevel, "local", scenario.type);
    assert.equal(result.changes[0].changeType, "replaced", scenario.type);
    assert.equal(result.validation.isFeasible, true, scenario.type);
  }
});

test("recovers a recorded unexpected expense without counting it twice", () => {
  const context = createContext();
  const preferences = createPreferences({ totalBudget: 400 });
  const disruption = createDisruption("unexpected_expense", {
    affectedAttractionIds: [],
    date: null,
    startTime: null,
    endTime: null,
    details: { amount: 300, reason: "Recorded expense" },
  });
  const trip = tripWithAffectedAttraction(context, preferences, {
    actualSpent: 300,
    disruptions: [disruption],
  });
  const result = recoverItinerary({ trip, disruption, context });
  assert.equal(result.isFeasible, true, JSON.stringify(result.validation?.violations));
  assert.equal(result.recoveryLevel, "local");
  assert.equal(result.proposedBudget.actualSpent, 300);
  assert.ok(result.proposedBudget.projectedTotalCost <= preferences.totalBudget);
  assert.equal(result.changes[0].changeType, "replaced");
  assert.equal(result.changes[0].newActivityId, "REC-ACT-HYD001-HYD003");
});

test("adds an independent activity when removal would otherwise reduce coverage", () => {
  const context = createContext();
  context.attractions[1] = {
    ...context.attractions[1],
    isAvailable: false,
  };
  context.attractions[2] = {
    ...context.attractions[2],
    isAvailable: false,
  };
  const addedAttraction = {
    attractionId: "HYD004",
    name: "Evening Gallery",
    city: "Hyderabad",
    description: "Independent recovery addition fixture",
    categories: ["art"],
    location: { latitude: 17.41, longitude: 78.51 },
    estimatedCost: 50,
    durationMinutes: 45,
    openingHours: {
      monday: [],
      tuesday: [],
      wednesday: [],
      thursday: [],
      friday: [],
      saturday: [],
      sunday: [["12:00", "18:00"]],
    },
    environment: "indoor",
    accessibility: {
      wheelchairAccessible: true,
      lowWalkingRequired: true,
    },
    weatherSuitability: ["clear", "cloudy", "rain", "heavy_rain"],
    popularityScore: 50,
    baseCrowdLevel: "low",
    isAvailable: true,
    dataSource: "deterministic_test_fixture",
    lastVerifiedAt: null,
  };
  context.attractions.push(addedAttraction);
  const locationIds = ["START", "HYD001", "HYD002", "HYD003", "HYD004", "FIX001"];
  for (const from of locationIds) {
    context.travelMatrix[from] ??= {};
    for (const to of locationIds) {
      if (from !== to) {
        context.travelMatrix[from][to] = {
          durationMinutes: from === "START" ? 15 : 12,
          distanceKm: from === "START" ? 3.2 : 2.4,
          estimatedCost: from === "START" ? 25 : 20,
          source: "estimated",
        };
      }
    }
  }
  const preferences = createPreferences({ totalBudget: 400 });
  const disruption = createDisruption("unexpected_expense", {
    affectedAttractionIds: [],
    date: null,
    startTime: null,
    endTime: null,
    details: { amount: 300, reason: "Recorded expense" },
  });
  const optionalCommitment = {
    ...createActivity(context.attractions[0]),
    type: "commitment",
    attractionId: null,
    commitmentId: "FIX001",
    name: "Flexible appointment",
    location: { latitude: 17.39, longitude: 78.49 },
    travelFromPrevious: { ...context.travelMatrix.START.FIX001 },
  };
  const trip = createRecoveryTrip({
    context,
    preferences,
    itinerary: [createDay(1, [optionalCommitment]), createDay(2, [])],
    actualSpent: 300,
    disruptions: [disruption],
  });
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true, JSON.stringify(result.validation?.violations));
  assert.equal(result.recoveryLevel, "cross_day");
  assert.equal(result.proposedBudget.actualSpent, 300);
  assert.deepEqual(
    result.changes.map((change) => change.changeType).sort(),
    ["added", "removed"]
  );
  assert.equal(
    findActivity(result.proposedItinerary, result.changes.find(
      (change) => change.changeType === "added"
    ).newActivityId).attractionId,
    "HYD004"
  );
  assert.equal(result.validation.isFeasible, true);
});

test("escalates from local to same-day and reschedules with the original ID", () => {
  const context = createContext();
  context.attractions[1] = {
    ...context.attractions[1],
    isAvailable: false,
  };
  context.attractions[2] = {
    ...context.attractions[2],
    isAvailable: false,
  };
  const disruption = createDisruption("attraction_unavailable", {
    startTime: "09:00",
    endTime: "12:00",
    details: { isAvailable: false, reason: "Temporary closure" },
  });
  const trip = tripWithAffectedAttraction(
    context,
    createPreferences(),
    { disruptions: [disruption] }
  );
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true);
  assert.equal(result.recoveryLevel, "same_day");
  assert.deepEqual(result.attemptedLevels, ["local", "same_day"]);
  assert.deepEqual(
    result.changes.map((change) => change.changeType),
    ["rescheduled"]
  );
  assert.equal(result.changes[0].oldActivityId, "ACT-HYD001");
  assert.equal(result.changes[0].newActivityId, "ACT-HYD001");
  assert.equal(findActivity(result.proposedItinerary, "ACT-HYD001").startTime, "12:00");
});

test("escalates to cross-day and retains the moved activity ID", () => {
  const context = createContext();
  context.attractions[1] = {
    ...context.attractions[1],
    isAvailable: false,
  };
  context.attractions[2] = {
    ...context.attractions[2],
    isAvailable: false,
  };
  const disruption = createDisruption("attraction_unavailable", {
    date: "2099-01-10",
    details: { isAvailable: false, reason: "Closed for day one" },
  });
  const trip = tripWithAffectedAttraction(
    context,
    createPreferences(),
    { disruptions: [disruption] }
  );
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true);
  assert.equal(result.recoveryLevel, "cross_day");
  assert.deepEqual(result.attemptedLevels, ["local", "same_day", "cross_day"]);
  assert.ok(result.changes.some((change) => change.changeType === "moved"));
  const moved = findActivity(result.proposedItinerary, "ACT-HYD001");
  assert.equal(result.proposedItinerary.find((day) => day.activities.includes(moved)).dayNumber, 2);
  assert.equal(result.validation.isFeasible, true);
});

test("preserves completed activities and fixed commitments during local repair", () => {
  const context = createContext();
  const preferences = createPreferences({
    weatherConstraintMandatory: false,
    fixedCommitments: [
      {
        commitmentId: "FIX001",
        title: "Fixed appointment",
        attractionId: null,
        date: "2099-01-10",
        startTime: "12:00",
        endTime: "13:00",
        location: { latitude: 17.39, longitude: 78.49 },
        estimatedCost: 200,
      },
    ],
  });
  const completed = createActivity(context.attractions[2], {
    startTime: "09:00",
    endTime: "10:00",
    status: "completed",
    actualCost: 125,
    completedAt: "2099-01-10T03:30:00Z",
  });
  const affected = createActivity(context.attractions[0], {
    startTime: "10:15",
    endTime: "11:15",
    travelFromPrevious: { ...context.travelMatrix.HYD003.HYD001 },
  });
  const fixed = {
    activityId: "FIX-FIX001",
    type: "commitment",
    attractionId: null,
    commitmentId: "FIX001",
    name: "Fixed appointment",
    location: { latitude: 17.39, longitude: 78.49 },
    startTime: "12:00",
    endTime: "13:00",
    durationMinutes: 60,
    estimatedCost: 200,
    actualCost: null,
    travelFromPrevious: { ...context.travelMatrix.HYD001.FIX001 },
    status: "upcoming",
    isFixed: true,
    crowdLevel: null,
    crowdSource: null,
    weatherCondition: null,
    weatherSource: "unavailable",
    completedAt: null,
  };
  const itinerary = [
    createDay(1, [completed, affected, fixed]),
    createDay(2, []),
  ];
  const disruption = createDisruption("attraction_unavailable", {
    details: { isAvailable: false, reason: "Closure" },
  });
  const trip = createRecoveryTrip({
    context,
    preferences,
    itinerary,
    actualSpent: 125,
    disruptions: [disruption],
  });
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true, JSON.stringify(result.validation?.violations));
  assert.equal(result.recoveryLevel, "local");
  assert.deepEqual(
    findActivity(result.proposedItinerary, completed.activityId),
    completed
  );
  assert.deepEqual(
    findActivity(result.proposedItinerary, fixed.activityId),
    { ...fixed, travelFromPrevious: context.travelMatrix.HYD002.FIX001 }
  );
  assert.equal(result.proposedBudget.actualSpent, 125);
});

test("applies simultaneous active disruptions and sequential committed recovery state", () => {
  const context = createContext();
  context.attractions[2] = {
    ...context.attractions[2],
    accessibility: {
      ...context.attractions[2].accessibility,
      wheelchairAccessible: true,
    },
  };
  const preferences = createPreferences({
    weatherConstraintMandatory: true,
    accessibilityRequirements: {
      wheelchairAccessible: true,
      lowWalkingRequired: false,
    },
  });
  const weather = createDisruption("weather", {
    disruptionId: "DIS-RAIN",
    details: { weatherCondition: "heavy_rain" },
  });
  const access = createDisruption("accessibility", {
    disruptionId: "DIS-ACCESS",
    details: { wheelchairAccessible: false },
  });
  const trip = tripWithAffectedAttraction(context, preferences, {
    disruptions: [weather, access],
  });
  const first = recoverItinerary({
    trip,
    disruption: weather,
    context: { ...context, activeDisruptions: [weather, access] },
  });
  assert.equal(first.isFeasible, true);
  assert.equal(first.recoveryLevel, "local");
  assert.equal(first.changes[0].changeType, "replaced");

  const acceptedTrip = createRecoveryTrip({
    context,
    preferences,
    itinerary: first.proposedItinerary,
    actualSpent: first.proposedBudget.actualSpent,
    disruptions: [weather, access],
  });
  const closure = createDisruption("attraction_unavailable", {
    disruptionId: "DIS-CLOSE-NEW",
    affectedAttractionIds: [
      findActivity(first.proposedItinerary, first.changes[0].newActivityId)
        .attractionId,
    ],
    details: { isAvailable: false, reason: "Later closure" },
  });
  acceptedTrip.disruptions.push(closure);
  const second = recoverItinerary({
    trip: acceptedTrip,
    disruption: closure,
    context: { ...context, activeDisruptions: [weather, access, closure] },
  });
  assert.equal(
    second.isFeasible,
    true,
    JSON.stringify(second.validation?.violations)
  );
  assert.equal(
    second.recoveryLevel,
    "local",
    JSON.stringify(second.validation?.violations)
  );
  assert.equal(second.validation.isFeasible, true);
  assert.equal(second.changes[0].changeType, "replaced");
  assert.notEqual(second.changes[0].newActivityId, first.changes[0].newActivityId);
});

test("moves an activity forward instead of scheduling before current progress", () => {
  const context = createContext();
  const preferences = createPreferences({ weatherConstraintMandatory: true });
  const disruption = createDisruption("weather", {
    details: { weatherCondition: "heavy_rain" },
  });
  const trip = tripWithAffectedAttraction(context, preferences, {
    disruptions: [disruption],
  });
  trip.progress.currentTime = "10:30";
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true);
  assert.equal(result.recoveryLevel, "same_day");
  const rescheduled = result.proposedItinerary[0].activities.find(
    (activity) => activity.status === "upcoming"
  );
  assert.ok(timeToMinutes(rescheduled.startTime) >= timeToMinutes("10:30"));
});

test("returns explicit unsuccessful recovery for an immutable affected commitment", () => {
  const context = createContext();
  const preferences = createPreferences({
    fixedCommitments: [
      {
        commitmentId: "FIX001",
        title: "Reserved attraction visit",
        attractionId: "HYD001",
        date: "2099-01-10",
        startTime: "10:00",
        endTime: "11:00",
        location: { ...context.attractions[0].location },
        estimatedCost: 100,
      },
    ],
  });
  const commitment = {
    activityId: "FIX-FIX001",
    type: "commitment",
    attractionId: "HYD001",
    commitmentId: "FIX001",
    name: "Reserved attraction visit",
    location: { ...context.attractions[0].location },
    startTime: "10:00",
    endTime: "11:00",
    durationMinutes: 60,
    estimatedCost: 100,
    actualCost: null,
    travelFromPrevious: { ...context.travelMatrix.START.HYD001 },
    status: "upcoming",
    isFixed: true,
    crowdLevel: null,
    crowdSource: null,
    weatherCondition: null,
    weatherSource: "unavailable",
    completedAt: null,
  };
  const disruption = createDisruption("attraction_unavailable", {
    details: { isAvailable: false, reason: "Permanent closure" },
  });
  const trip = createRecoveryTrip({
    context,
    preferences,
    itinerary: [createDay(1, [commitment]), createDay(2, [])],
    disruptions: [disruption],
  });
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, false);
  assert.equal(result.recoveryLevel, "none");
  assert.deepEqual(result.proposedItinerary, []);
  assert.equal(result.proposedBudget, null);
  assert.deepEqual(result.attemptedLevels, ["local", "same_day", "cross_day"]);
  assert.ok(
    result.validation.violations.some(
      (violation) => violation.code === "ATTRACTION_UNAVAILABLE"
    )
  );
});

test("reports bounded-search exhaustion without claiming infeasibility", () => {
  const context = createContext({
    searchLimits: { maxSearchExpansions: 0 },
  });
  const disruption = createDisruption("attraction_unavailable", {
    details: { isAvailable: false, reason: "Closure" },
  });
  const trip = tripWithAffectedAttraction(
    context,
    createPreferences(),
    { disruptions: [disruption] }
  );
  const result = recoverItinerary({ trip, disruption, context });
  assert.equal(result.isFeasible, false);
  assert.equal(result.searchLimitReached, true);
  assert.match(result.explanation, /bounded search/i);
  assert.deepEqual(result.attemptedLevels, ["local", "same_day", "cross_day"]);
});

test("does not mutate inputs and returns no-op recovery when validation passes", () => {
  const context = createContext();
  const disruption = createDisruption("weather", {
    date: "2099-01-12",
    details: { weatherCondition: "heavy_rain" },
  });
  const trip = createRecoveryTrip({
    context,
    preferences: createPreferences(),
    itinerary: createValidItinerary(context),
  });
  const savedTrip = structuredClone(trip);
  const savedContext = structuredClone(context);
  const result = recoverItinerary({ trip, disruption, context });

  assert.equal(result.isFeasible, true);
  assert.deepEqual(result.attemptedLevels, []);
  assert.deepEqual(result.changes, []);
  assert.deepEqual(trip, savedTrip);
  assert.deepEqual(context, savedContext);
});

test("selects the same recovery candidate deterministically", () => {
  const context = createContext();
  const preferences = createPreferences({ weatherConstraintMandatory: true });
  const disruption = createDisruption("weather", {
    details: { weatherCondition: "heavy_rain" },
  });
  const trip = tripWithAffectedAttraction(context, preferences, {
    disruptions: [disruption],
  });
  const savedTrip = structuredClone(trip);
  const savedContext = structuredClone(context);

  const first = recoverItinerary({ trip, disruption, context });
  const second = recoverItinerary({ trip, disruption, context });
  assert.equal(first.isFeasible, true);
  assert.equal(second.isFeasible, true);
  assert.equal(first.recoveryLevel, second.recoveryLevel);
  assert.deepEqual(first.proposedItinerary, second.proposedItinerary);
  assert.deepEqual(first.changes, second.changes);
  assert.deepEqual(trip, savedTrip);
  assert.deepEqual(context, savedContext);
});

test("latest resolved and expired records override stale active disruptions", () => {
  const context = createContext();
  const preferences = createPreferences();
  for (const status of ["resolved", "expired"]) {
    const staleActive = createDisruption("weather", {
      disruptionId: `DIS-STALE-${status}`,
      details: { weatherCondition: "heavy_rain" },
    });
    const trip = tripWithAffectedAttraction(context, preferences, {
      disruptions: [{ ...staleActive, status }],
    });
    const result = recoverItinerary({
      trip,
      disruption: staleActive,
      context: {
        ...context,
        activeDisruptions: [staleActive],
      },
    });
    assert.equal(result.isFeasible, true, status);
    assert.deepEqual(result.attemptedLevels, [], status);
    assert.deepEqual(result.changes, [], status);
  }
});
