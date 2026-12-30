import test from "node:test";
import assert from "node:assert/strict";

import { validateItinerary } from "../../algorithms/validator.js";
import {
  createActivity,
  createContext,
  createDay,
  createPreferences,
  createValidItinerary,
} from "./algorithmFixtures.js";

function findViolation(validation, code) {
  return validation.violations.find((violation) => violation.code === code);
}

test("accepts a fully feasible multi-day itinerary and returns consistent metrics", () => {
  const context = createContext();
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences(),
    context,
  });
  assert.equal(validation.isFeasible, true);
  assert.equal(validation.hardViolationCount, 0);
  assert.equal(validation.satisfiedHardConstraints, validation.applicableHardConstraints);
  assert.equal(validation.constraintSatisfactionRate, 100);
});

test("reports a budget overrun and keeps hard constraint counts consistent", () => {
  const context = createContext();
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences(),
    context,
    actualSpent: 3000,
  });
  assert.equal(validation.isFeasible, false);
  assert.ok(findViolation(validation, "BUDGET_EXCEEDED"));
  assert.equal(
    validation.applicableHardConstraints - validation.satisfiedHardConstraints,
    validation.hardViolationCount
  );
});

test("requires recovery expenditure to match the latest trip state", () => {
  const context = createContext();
  context.currentTrip = {
    budget: { actualSpent: 300 },
    itinerary: createValidItinerary(context),
    disruptions: [],
  };
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences(),
    context,
    actualSpent: 200,
  });
  assert.ok(findViolation(validation, "BUDGET_EXCEEDED"));

  const expenseContext = createContext();
  expenseContext.currentTrip = {
    budget: { actualSpent: 700 },
    itinerary: [
      createDay(1, []),
      createDay(2, []),
    ],
    disruptions: [
      {
        disruptionId: "DIS-EXPENSE",
        type: "unexpected_expense",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: [],
        date: null,
        startTime: null,
        endTime: null,
        details: { amount: 700, reason: "Recorded expense" },
        status: "resolved",
      },
    ],
  };
  const consistent = validateItinerary({
    itinerary: createValidItinerary(expenseContext),
    preferences: createPreferences(),
    context: expenseContext,
    actualSpent: 700,
  });
  assert.equal(findViolation(consistent, "BUDGET_EXCEEDED"), undefined);
});

test("reports unknown mandatory accessibility as unverified", () => {
  const context = createContext();
  context.attractions[0] = {
    ...context.attractions[0],
    accessibility: {
      ...context.attractions[0].accessibility,
      wheelchairAccessible: null,
    },
  };
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      accessibilityRequirements: {
        wheelchairAccessible: true,
        lowWalkingRequired: false,
      },
    }),
    context,
  });
  assert.ok(findViolation(validation, "ACCESSIBILITY_UNVERIFIED"));
});

test("enforces attraction availability and closed opening hours", () => {
  const context = createContext();
  context.attractions[0] = {
    ...context.attractions[0],
    isAvailable: false,
    openingHours: {
      monday: [],
      tuesday: [],
      wednesday: [],
      thursday: [],
      friday: [],
      saturday: [],
      sunday: [],
    },
  };
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(validation, "ATTRACTION_UNAVAILABLE"));
  assert.ok(findViolation(validation, "OUTSIDE_OPENING_HOURS"));
});

test("reports overlaps between distinct activities", () => {
  const context = createContext();
  const first = createActivity(context.attractions[0]);
  const second = createActivity(context.attractions[1], {
    activityId: "ACT-HYD002-OVERLAP",
    startTime: "10:30",
    endTime: "11:30",
  });
  const validation = validateItinerary({
    itinerary: [
      createDay(1, [first, second]),
      createDay(2, [createActivity(context.attractions[2])]),
    ],
    preferences: createPreferences({ numberOfDays: 2 }),
    context,
  });
  assert.ok(findViolation(validation, "ACTIVITY_OVERLAP"));
});

test("reports insufficient and missing inbound travel estimates", () => {
  const context = createContext();
  const itinerary = createValidItinerary(context);
  itinerary[0].activities[0].travelFromPrevious.durationMinutes = 75;
  const insufficient = validateItinerary({
    itinerary,
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(insufficient, "INSUFFICIENT_TRAVEL_TIME"));

  itinerary[0].activities[0].travelFromPrevious = null;
  const missing = validateItinerary({
    itinerary,
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(missing, "INSUFFICIENT_TRAVEL_TIME"));
  assert.ok(findViolation(missing, "BUDGET_EXCEEDED"));

  const mismatchedContext = createContext();
  const mismatchedItinerary = createValidItinerary(mismatchedContext);
  mismatchedItinerary[0].activities[0].travelFromPrevious.durationMinutes = 20;
  const mismatched = validateItinerary({
    itinerary: mismatchedItinerary,
    preferences: createPreferences(),
    context: mismatchedContext,
  });
  assert.ok(findViolation(mismatched, "INSUFFICIENT_TRAVEL_TIME"));

  const missingRouteContext = createContext();
  delete missingRouteContext.travelMatrix.START.HYD001;
  const missingRoute = validateItinerary({
    itinerary: createValidItinerary(missingRouteContext),
    preferences: createPreferences(),
    context: missingRouteContext,
  });
  assert.ok(findViolation(missingRoute, "INSUFFICIENT_TRAVEL_TIME"));
});

test("validates the requested consecutive dates and day numbers", () => {
  const context = createContext();
  const itinerary = createValidItinerary(context);
  itinerary[1].date = "2099-01-12";
  itinerary[1].dayNumber = 3;
  const invalidDays = validateItinerary({
    itinerary,
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(invalidDays, "OUTSIDE_DAILY_TIME_LIMIT"));

  const wrongDuration = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({ numberOfDays: 3 }),
    context,
  });
  assert.ok(findViolation(wrongDuration, "OUTSIDE_DAILY_TIME_LIMIT"));
});

test("validates travel against the previous location using the directed matrix pair", () => {
  const context = createContext();
  context.travelMatrix.HYD002.HYD001 = {
    durationMinutes: 90,
    distanceKm: 30,
    estimatedCost: 200,
    source: "estimated",
  };
  const first = createActivity(context.attractions[0]);
  const second = createActivity(context.attractions[1], {
    startTime: "12:00",
    endTime: "13:00",
    travelFromPrevious: {
      durationMinutes: 12,
      distanceKm: 2.4,
      estimatedCost: 20,
      source: "estimated",
    },
  });
  const validation = validateItinerary({
    itinerary: [
      createDay(1, [first, second]),
      createDay(2, []),
    ],
    preferences: createPreferences(),
    context,
  });
  assert.equal(findViolation(validation, "INSUFFICIENT_TRAVEL_TIME"), undefined);
});

test("treats crowd tolerance as a warning unless it is mandatory", () => {
  const context = createContext();
  context.crowdEstimates = context.crowdEstimates.map((estimate) =>
    estimate.attractionId === "HYD001"
      ? { ...estimate, crowdLevel: "high" }
      : estimate
  );
  const optional = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({ crowdTolerance: "low" }),
    context,
  });
  assert.equal(optional.isFeasible, true);
  assert.ok(optional.warnings.some((warning) => warning.code === "CROWD_LIMIT_EXCEEDED"));

  const mandatory = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      crowdTolerance: "low",
      crowdConstraintMandatory: true,
    }),
    context,
  });
  assert.ok(findViolation(mandatory, "CROWD_LIMIT_EXCEEDED"));
});

test("checks mandatory weather suitability and explicitly reports missing forecasts", () => {
  const context = createContext();
  context.weatherForecast = context.weatherForecast.map((forecast) =>
    forecast.date === "2099-01-10"
      ? { ...forecast, condition: "rain" }
      : forecast
  );
  const unsuitable = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({ weatherConstraintMandatory: true }),
    context,
  });
  assert.ok(findViolation(unsuitable, "WEATHER_UNSUITABLE"));

  context.weatherForecast = [];
  const unavailable = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({ weatherConstraintMandatory: true }),
    context,
  });
  assert.ok(findViolation(unavailable, "WEATHER_DATA_UNAVAILABLE"));

  const knownAndUnknown = createContext();
  knownAndUnknown.weatherForecast.push({
    date: "2099-01-10",
    startTime: "09:00",
    endTime: "18:00",
    condition: "unknown",
    source: "unavailable",
  });
  const covered = validateItinerary({
    itinerary: createValidItinerary(knownAndUnknown),
    preferences: createPreferences({ weatherConstraintMandatory: true }),
    context: knownAndUnknown,
  });
  assert.equal(covered.isFeasible, true);
});

test("requires fixed commitments with their exact date, time, and cost", () => {
  const context = createContext();
  const commitment = {
    commitmentId: "FIX001",
    title: "Reserved visit",
    attractionId: null,
    date: "2099-01-10",
    startTime: "12:00",
    endTime: "13:00",
    location: { latitude: 17.39, longitude: 78.49 },
    estimatedCost: 200,
  };
  const fixedActivity = {
    activityId: "FIX-FIX001",
    type: "commitment",
    attractionId: null,
    commitmentId: "FIX001",
    name: "Reserved visit",
    location: commitment.location,
    startTime: "12:00",
    endTime: "13:00",
    durationMinutes: 60,
    estimatedCost: 200,
    actualCost: null,
    travelFromPrevious: {
      durationMinutes: 12,
      distanceKm: 2.4,
      estimatedCost: 20,
      source: "estimated",
    },
    status: "upcoming",
    isFixed: true,
    crowdLevel: null,
    crowdSource: null,
    weatherCondition: null,
    weatherSource: "unavailable",
    completedAt: null,
  };
  const preferences = createPreferences({
    weatherConstraintMandatory: false,
    fixedCommitments: [commitment],
  });
  const itinerary = [
    createDay(1, [createActivity(context.attractions[0]), fixedActivity]),
    createDay(2, [createActivity(context.attractions[1])]),
  ];
  assert.equal(validateItinerary({ itinerary, preferences, context }).isFeasible, true);

  const cancelled = {
    ...fixedActivity,
    status: "cancelled",
  };
  const cancelledValidation = validateItinerary({
    itinerary: [
      createDay(1, [itinerary[0].activities[0], cancelled]),
      itinerary[1],
    ],
    preferences,
    context,
  });
  assert.ok(findViolation(cancelledValidation, "FIXED_COMMITMENT_CONFLICT"));

  const modified = {
    ...fixedActivity,
    location: { ...fixedActivity.location, latitude: 17.5 },
  };
  const modifiedValidation = validateItinerary({
    itinerary: [
      createDay(1, [itinerary[0].activities[0], modified]),
      itinerary[1],
    ],
    preferences,
    context,
  });
  assert.ok(findViolation(modifiedValidation, "FIXED_COMMITMENT_CONFLICT"));

  itinerary[0].activities = [itinerary[0].activities[0]];
  const missing = validateItinerary({ itinerary, preferences, context });
  assert.ok(findViolation(missing, "FIXED_COMMITMENT_CONFLICT"));
});

test("preserves completed activities and does not recheck them against later disruptions", () => {
  const context = createContext();
  const completed = createActivity(context.attractions[0], {
    status: "completed",
    actualCost: 125,
    completedAt: "2099-01-10T05:00:00Z",
  });
  const currentTrip = {
    budget: { actualSpent: 125 },
    itinerary: [
      createDay(1, [completed]),
      createDay(2, [createActivity(context.attractions[1])]),
    ],
    disruptions: [
      {
        disruptionId: "DIS-WEATHER",
        type: "weather",
        source: "simulated",
        affectedActivityIds: ["ACT-HYD001"],
        affectedAttractionIds: [],
        date: "2099-01-10",
        startTime: "09:00",
        endTime: "18:00",
        details: { weatherCondition: "heavy_rain" },
        status: "active",
      },
    ],
  };
  context.currentTrip = currentTrip;
  const candidate = [
    createDay(1, [completed]),
    createDay(2, [createActivity(context.attractions[1])]),
  ];
  const preserved = validateItinerary({
    itinerary: candidate,
    preferences: createPreferences(),
    context,
    actualSpent: 125,
  });
  assert.equal(preserved.isFeasible, true);

  candidate[0].activities = [];
  const modified = validateItinerary({
    itinerary: candidate,
    preferences: createPreferences(),
    context,
    actualSpent: 125,
  });
  assert.ok(findViolation(modified, "COMPLETED_ACTIVITY_MODIFIED"));
});

test("rejects duplicated completed attractions and fabricated completed activities", () => {
  const context = createContext();
  const completed = createActivity(context.attractions[0], {
    status: "completed",
    actualCost: 125,
    completedAt: "2099-01-10T05:00:00Z",
  });
  context.currentTrip = {
    budget: { actualSpent: 125 },
    itinerary: [
      createDay(1, [completed]),
      createDay(2, []),
    ],
    disruptions: [],
  };
  const duplicate = validateItinerary({
    itinerary: [
      createDay(1, [completed]),
      createDay(2, [
        createActivity(context.attractions[0], {
          activityId: "ACT-HYD001-REVISIT",
        }),
      ]),
    ],
    preferences: createPreferences(),
    context,
    actualSpent: 125,
  });
  assert.ok(findViolation(duplicate, "DUPLICATE_ATTRACTION"));

  const noHistoryContext = createContext();
  noHistoryContext.currentTrip = {
    itinerary: [
      createDay(1, []),
      createDay(2, []),
    ],
    disruptions: [],
  };
  const fabricated = validateItinerary({
    itinerary: [
      createDay(1, [
        createActivity(noHistoryContext.attractions[0], {
          status: "completed",
          actualCost: 125,
          completedAt: "2099-01-10T05:00:00Z",
        }),
      ]),
      createDay(2, []),
    ],
    preferences: createPreferences(),
    context: noHistoryContext,
    actualSpent: 125,
  });
  assert.ok(findViolation(fabricated, "COMPLETED_ACTIVITY_MODIFIED"));
});

test("rejects completed activities without a nonnegative actual cost", () => {
  const context = createContext();
  const completed = createActivity(context.attractions[0], {
    status: "completed",
    actualCost: null,
  });
  assert.throws(
    () =>
      validateItinerary({
        itinerary: [
          createDay(1, [completed]),
          createDay(2, [createActivity(context.attractions[1])]),
        ],
        preferences: createPreferences(),
        context,
      }),
    /invalid activity/
  );
});

test("prevents duplicate attraction visits and simultaneous hard-constraint violations", () => {
  const context = createContext();
  const duplicate = createActivity(context.attractions[0], {
    activityId: "ACT-HYD001-D2",
  });
  const validation = validateItinerary({
    itinerary: [
      createDay(1, [createActivity(context.attractions[0])]),
      createDay(2, [duplicate]),
    ],
    preferences: createPreferences({ totalBudget: 100 }),
    context,
    actualSpent: 200,
  });
  assert.ok(findViolation(validation, "DUPLICATE_ATTRACTION"));
  assert.ok(findViolation(validation, "BUDGET_EXCEEDED"));
  assert.ok(validation.hardViolationCount >= 2);
});

test("applies active availability and accessibility disruptions", () => {
  const context = createContext({
    activeDisruptions: [
      {
        disruptionId: "DIS-CLOSED",
        type: "attraction_unavailable",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: "2099-01-10",
        startTime: null,
        endTime: null,
        details: { isAvailable: false, reason: "Closure" },
        status: "active",
      },
      {
        disruptionId: "DIS-ACCESS",
        type: "accessibility",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: null,
        startTime: null,
        endTime: null,
        details: { wheelchairAccessible: false },
        status: "active",
      },
    ],
  });
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      accessibilityRequirements: {
        wheelchairAccessible: true,
        lowWalkingRequired: false,
      },
    }),
    context,
  });
  assert.ok(findViolation(validation, "ATTRACTION_UNAVAILABLE"));
  assert.ok(findViolation(validation, "ACCESSIBILITY_MISMATCH"));
});

test("treats null accessibility disruption data as unknown", () => {
  const context = createContext({
    activeDisruptions: [
      {
        disruptionId: "DIS-ACCESS-UNKNOWN",
        type: "accessibility",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: null,
        startTime: null,
        endTime: null,
        details: { wheelchairAccessible: null },
        status: "active",
      },
    ],
  });
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      accessibilityRequirements: {
        wheelchairAccessible: true,
        lowWalkingRequired: false,
      },
    }),
    context,
  });
  assert.ok(findViolation(validation, "ACCESSIBILITY_UNVERIFIED"));
});

test("enforces mandatory low-walking accessibility independently", () => {
  const context = createContext();
  context.attractions[0] = {
    ...context.attractions[0],
    accessibility: {
      ...context.attractions[0].accessibility,
      lowWalkingRequired: false,
    },
  };
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      accessibilityRequirements: {
        wheelchairAccessible: false,
        lowWalkingRequired: true,
      },
    }),
    context,
  });
  assert.ok(findViolation(validation, "ACCESSIBILITY_MISMATCH"));
});

test("applies active weather and crowd disruptions to mandatory constraints", () => {
  const context = createContext({
    activeDisruptions: [
      {
        disruptionId: "DIS-RAIN",
        type: "weather",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: "2099-01-10",
        startTime: "09:00",
        endTime: "18:00",
        details: { weatherCondition: "heavy_rain" },
        status: "active",
      },
      {
        disruptionId: "DIS-CROWD",
        type: "crowd",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: "2099-01-10",
        startTime: "09:00",
        endTime: "18:00",
        details: { crowdLevel: "high" },
        status: "active",
      },
    ],
  });
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      weatherConstraintMandatory: true,
      crowdConstraintMandatory: true,
      crowdTolerance: "low",
    }),
    context,
  });
  assert.ok(findViolation(validation, "WEATHER_UNSUITABLE"));
  assert.ok(findViolation(validation, "CROWD_LIMIT_EXCEEDED"));
});

test("active weather and crowd disruptions override baseline estimates", () => {
  const context = createContext({
    activeDisruptions: [
      {
        disruptionId: "DIS-CLEAR",
        type: "weather",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: "2099-01-10",
        startTime: "09:00",
        endTime: "18:00",
        details: { weatherCondition: "clear" },
        status: "active",
      },
      {
        disruptionId: "DIS-LOW-CROWD",
        type: "crowd",
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: ["HYD001"],
        date: "2099-01-10",
        startTime: "09:00",
        endTime: "18:00",
        details: { crowdLevel: "low" },
        status: "active",
      },
    ],
  });
  context.weatherForecast[0] = {
    ...context.weatherForecast[0],
    condition: "rain",
  };
  context.crowdEstimates = context.crowdEstimates.map((estimate) =>
    estimate.attractionId === "HYD001" && estimate.date === "2099-01-10"
      ? { ...estimate, crowdLevel: "high" }
      : estimate
  );
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({
      weatherConstraintMandatory: true,
      crowdConstraintMandatory: true,
      crowdTolerance: "low",
    }),
    context,
  });
  assert.equal(findViolation(validation, "WEATHER_UNSUITABLE"), undefined);
  assert.equal(findViolation(validation, "CROWD_LIMIT_EXCEEDED"), undefined);
});

test("resolved and expired trip disruptions supersede prior active copies", () => {
  for (const status of ["resolved", "expired"]) {
    const disruption = {
      disruptionId: "DIS-STATUS",
      type: "weather",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: ["HYD001"],
      date: "2099-01-10",
      startTime: "09:00",
      endTime: "18:00",
      details: { weatherCondition: "heavy_rain" },
    };
    const context = createContext({
      activeDisruptions: [{ ...disruption, status: "active" }],
      currentTrip: {
        itinerary: [
          createDay(1, []),
          createDay(2, []),
        ],
        disruptions: [{ ...disruption, status }],
      },
    });
    const validation = validateItinerary({
      itinerary: createValidItinerary(context),
      preferences: createPreferences({ weatherConstraintMandatory: true }),
      context,
    });
    assert.equal(validation.isFeasible, true, `${status} disruption should not apply`);
  }
});

test("latest committed active disruption overrides a stale resolved copy", () => {
  const active = {
    disruptionId: "DIS-LATEST",
    type: "weather",
    source: "user_reported",
    affectedActivityIds: [],
    affectedAttractionIds: ["HYD001"],
    date: "2099-01-10",
    startTime: "09:00",
    endTime: "18:00",
    details: { weatherCondition: "heavy_rain" },
    status: "active",
  };
  const context = createContext({
    activeDisruptions: [{ ...active, status: "resolved" }],
    currentTrip: {
      itinerary: [
        createDay(1, []),
        createDay(2, []),
      ],
      disruptions: [active],
    },
  });
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences({ weatherConstraintMandatory: true }),
    context,
  });
  assert.ok(findViolation(validation, "WEATHER_UNSUITABLE"));
});

test("uses the later current-trip progress time when checking inbound travel", () => {
  const context = createContext();
  context.currentTrip = {
    itinerary: [],
    disruptions: [],
    progress: {
      currentDate: "2099-01-10",
      currentTime: "10:30",
      currentLocation: { latitude: 17.38, longitude: 78.48 },
    },
  };
  const first = createActivity(context.attractions[0], {
    startTime: "11:00",
    endTime: "12:00",
    travelFromPrevious: {
      durationMinutes: 45,
      distanceKm: 8,
      estimatedCost: 70,
      source: "estimated",
    },
  });
  const validation = validateItinerary({
    itinerary: [
      createDay(1, [first]),
      createDay(2, [createActivity(context.attractions[1])]),
    ],
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(validation, "INSUFFICIENT_TRAVEL_TIME"));
});

test("rejects scheduling an upcoming activity before current trip progress", () => {
  const context = createContext();
  context.currentTrip = {
    itinerary: [
      createDay(1, []),
      createDay(2, []),
    ],
    disruptions: [],
    progress: {
      currentDate: "2099-01-10",
      currentTime: "10:30",
      currentLocation: { latitude: 17.385, longitude: 78.4867 },
    },
  };
  const validation = validateItinerary({
    itinerary: createValidItinerary(context),
    preferences: createPreferences(),
    context,
  });
  assert.ok(findViolation(validation, "OUTSIDE_DAILY_TIME_LIMIT"));
});

test("preserves fixed activities from the latest committed trip state", () => {
  const context = createContext();
  const fixed = {
    ...createActivity(context.attractions[0], {
      activityId: "FIX-OLD",
      type: "commitment",
      attractionId: null,
      commitmentId: "FIX001",
      isFixed: true,
    }),
    startTime: "12:00",
    endTime: "13:00",
    durationMinutes: 60,
  };
  const currentTrip = {
    itinerary: [
      createDay(1, [fixed]),
      createDay(2, [createActivity(context.attractions[1])]),
    ],
    disruptions: [],
  };
  context.currentTrip = currentTrip;
  const moved = {
    ...fixed,
    startTime: "13:00",
    endTime: "14:00",
  };
  const validation = validateItinerary({
    itinerary: [
      createDay(1, [moved]),
      createDay(2, [createActivity(context.attractions[1])]),
    ],
    preferences: createPreferences({ weatherConstraintMandatory: false }),
    context,
  });
  assert.ok(findViolation(validation, "FIXED_COMMITMENT_CONFLICT"));
});
