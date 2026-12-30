import test from "node:test";
import assert from "node:assert/strict";

import { generateItinerary } from "../../algorithms/generator.js";
import {
  createContext,
  createPreferences,
} from "./algorithmFixtures.js";

function addFeasibleAttractions(context, totalCount) {
  const template = context.attractions[0];
  while (context.attractions.length < totalCount) {
    const attractionId = `HYD${String(context.attractions.length + 1).padStart(3, "0")}`;
    context.attractions.push({
      ...template,
      attractionId,
      name: `Additional attraction ${attractionId}`,
      location: {
        latitude: template.location.latitude + context.attractions.length / 1000,
        longitude: template.location.longitude,
      },
    });
    for (const date of ["2099-01-10", "2099-01-11", "2099-01-12"]) {
      context.crowdEstimates.push({
        attractionId,
        date,
        startTime: "09:00",
        endTime: "18:00",
        crowdLevel: "medium",
        source: "simulated",
      });
    }
  }

  const locationIds = [
    "START",
    ...context.attractions.map((attraction) => attraction.attractionId),
    "FIX001",
  ];
  for (const from of locationIds) {
    context.travelMatrix[from] ??= {};
    for (const to of locationIds) {
      if (from !== to && !context.travelMatrix[from][to]) {
        context.travelMatrix[from][to] = {
          durationMinutes: from === "START" ? 15 : 12,
          distanceKm: from === "START" ? 3.2 : 2.4,
          estimatedCost: from === "START" ? 25 : 20,
          source: "estimated",
        };
      }
    }
  }
  return context;
}

function activityCountsByDay(result) {
  return result.itinerary.map(
    (day) =>
      day.activities.filter((activity) => activity.type === "attraction").length
  );
}

test("generates a meaningful, validated two-day itinerary with complete schema fields", () => {
  const context = createContext();
  const result = generateItinerary({
    preferences: createPreferences(),
    context,
  });
  assert.equal(result.isFeasible, true);
  assert.equal(result.itinerary.length, 2);
  assert.ok(
    result.itinerary.some((day) =>
      day.activities.some((activity) => activity.type === "attraction")
    )
  );
  assert.equal(result.validation.isFeasible, true);
  assert.ok(result.budget.projectedTotalCost <= result.budget.totalBudget);
  for (const day of result.itinerary) {
    assert.ok(Number.isInteger(day.estimatedActivityCost));
    assert.ok(Number.isInteger(day.estimatedTravelCost));
    for (const activity of day.activities) {
      assert.equal(typeof activity.activityId, "string");
      assert.equal(activity.status, "upcoming");
      assert.ok(activity.travelFromPrevious);
      assert.ok(activity.durationMinutes > 0);
    }
  }
});

test("uses both requested days when enough feasible attractions are available", () => {
  const result = generateItinerary({
    preferences: createPreferences(),
    context: addFeasibleAttractions(createContext(), 6),
  });
  assert.equal(result.isFeasible, true);
  assert.equal(activityCountsByDay(result).filter((count) => count > 0).length, 2);
  assert.ok(activityCountsByDay(result).every((count) => count > 0));
});

test("supports a feasible three-day itinerary and returns consecutive dates", () => {
  const result = generateItinerary({
    preferences: createPreferences({ numberOfDays: 3 }),
    context: createContext(),
  });
  assert.equal(result.isFeasible, true);
  assert.deepEqual(
    result.itinerary.map((day) => day.date),
    ["2099-01-10", "2099-01-11", "2099-01-12"]
  );
});

test("uses all three requested days when enough feasible attractions are available", () => {
  const result = generateItinerary({
    preferences: createPreferences({ numberOfDays: 3 }),
    context: addFeasibleAttractions(
      createContext({
        searchLimits: { schedulingGranularityMinutes: 60 },
      }),
      9
    ),
  });
  assert.equal(result.isFeasible, true);
  assert.equal(activityCountsByDay(result).filter((count) => count > 0).length, 3);
  assert.ok(activityCountsByDay(result).every((count) => count > 0));
});

test("returns explicit failure for a budget too small for any meaningful itinerary", () => {
  const result = generateItinerary({
    preferences: createPreferences({ totalBudget: 50 }),
    context: createContext(),
  });
  assert.equal(result.isFeasible, false);
  assert.deepEqual(result.itinerary, []);
  assert.match(result.explanation, /No feasible meaningful itinerary/);
  assert.ok(
    result.validation?.violations.some(
      (violation) => violation.code === "BUDGET_EXCEEDED"
    )
  );
});

test("filters unknown mandatory accessibility and retains known accessible options", () => {
  const result = generateItinerary({
    preferences: createPreferences({
      accessibilityRequirements: {
        wheelchairAccessible: true,
        lowWalkingRequired: false,
      },
    }),
    context: createContext(),
  });
  assert.equal(result.isFeasible, true);
  assert.ok(
    result.itinerary
      .flatMap((day) => day.activities)
      .every((activity) => activity.attractionId !== "HYD003")
  );
});

test("places fixed commitments exactly and schedules attractions around them", () => {
  const commitment = {
    commitmentId: "FIX001",
    title: "Reserved museum appointment",
    attractionId: null,
    date: "2099-01-10",
    startTime: "12:07",
    endTime: "13:23",
    location: { latitude: 17.39, longitude: 78.49 },
    estimatedCost: 200,
  };
  const result = generateItinerary({
    preferences: createPreferences({
      weatherConstraintMandatory: false,
      fixedCommitments: [commitment],
    }),
    context: createContext(),
  });
  assert.equal(result.isFeasible, true);
  const fixed = result.itinerary
    .flatMap((day) => day.activities)
    .find((activity) => activity.commitmentId === "FIX001");
  assert.ok(fixed);
  assert.equal(fixed.startTime, commitment.startTime);
  assert.equal(fixed.endTime, commitment.endTime);
  assert.equal(fixed.isFixed, true);
  assert.ok(
    result.itinerary
      .flatMap((day) => day.activities)
      .some((activity) => activity.type === "attraction")
  );
});

test("respects opening-hours, weather, and mandatory crowd restrictions", () => {
  const context = createContext();
  context.attractions = context.attractions.map((attraction) => {
    if (attraction.attractionId === "HYD001") {
      return {
        ...attraction,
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
    }
    if (attraction.attractionId === "HYD002") {
      return {
        ...attraction,
        weatherSuitability: ["clear"],
      };
    }
    return attraction;
  });
  context.weatherForecast = context.weatherForecast.map((forecast) =>
    forecast.date === "2099-01-10"
      ? { ...forecast, condition: "rain" }
      : forecast
  );
  context.crowdEstimates = context.crowdEstimates.map((estimate) =>
    estimate.attractionId === "HYD002" && estimate.date === "2099-01-10"
      ? { ...estimate, crowdLevel: "high" }
      : estimate
  );
  const result = generateItinerary({
    preferences: createPreferences({
      crowdTolerance: "low",
      crowdConstraintMandatory: true,
    }),
    context,
  });
  assert.equal(result.isFeasible, true);
  assert.ok(
    result.itinerary
      .flatMap((day) => day.activities)
      .every((activity) => activity.attractionId !== "HYD001")
  );
  assert.ok(
    result.itinerary[0].activities.every(
      (activity) => activity.attractionId !== "HYD002"
    )
  );
  assert.ok(
    result.itinerary[1].activities.some(
      (activity) => activity.attractionId === "HYD002"
    )
  );
});

test("uses directed travel estimates when building generated activities", () => {
  const context = createContext();
  context.attractions = [context.attractions[0]];
  context.travelMatrix.START.HYD001 = {
    durationMinutes: 45,
    distanceKm: 8,
    estimatedCost: 70,
    source: "osrm",
  };
  const result = generateItinerary({
    preferences: createPreferences(),
    context,
  });
  assert.equal(result.isFeasible, true);
  const generatedAttraction = result.itinerary
    .flatMap((day) => day.activities)
    .find((activity) => activity.attractionId === "HYD001");
  assert.equal(generatedAttraction.travelFromPrevious.durationMinutes, 45);
  assert.equal(generatedAttraction.travelFromPrevious.estimatedCost, 70);
});

test("does not report an empty plan as successful when no attractions are available", () => {
  const context = createContext({ attractions: [] });
  const result = generateItinerary({
    preferences: createPreferences(),
    context,
  });
  assert.equal(result.isFeasible, false);
  assert.deepEqual(result.itinerary, []);
  assert.equal(result.budget, null);
});

test("allows an empty day when only one attraction is feasible for a two-day trip", () => {
  const context = createContext();
  context.attractions = [context.attractions[0]];
  const result = generateItinerary({
    preferences: createPreferences(),
    context,
  });
  assert.equal(result.isFeasible, true);
  assert.deepEqual(activityCountsByDay(result).sort(), [0, 1]);
});

test("identifies search-limit exhaustion instead of claiming infeasibility", () => {
  const context = createContext({
    searchLimits: { maxSearchExpansions: 1 },
  });
  const result = generateItinerary({
    preferences: createPreferences(),
    context,
  });
  assert.equal(result.isFeasible, false);
  assert.equal(result.searchLimitReached, true);
  assert.match(result.explanation, /maximum expansion limit/i);
});

test("distinguishes beam pruning from reaching the expansion limit", () => {
  const result = generateItinerary({
    preferences: createPreferences(),
    context: createContext({
      searchLimits: {
        beamWidth: 1,
        maxSearchExpansions: 10000,
      },
    }),
  });
  assert.equal(result.searchLimitReached, true);
  assert.match(result.explanation, /beam or candidate pruning/);
  assert.match(result.explanation, /expansion limit was not reached/);
});

test("supports a zero expansion override as an immediate bounded failure", () => {
  const result = generateItinerary({
    preferences: createPreferences(),
    context: createContext({
      searchLimits: { maxSearchExpansions: 0 },
    }),
  });
  assert.equal(result.isFeasible, false);
  assert.equal(result.searchLimitReached, true);
  assert.deepEqual(result.itinerary, []);
});

test("is deterministic and does not mutate its input structures", () => {
  const context = createContext();
  const preferences = createPreferences();
  const originalContext = structuredClone(context);
  const originalPreferences = structuredClone(preferences);
  const first = generateItinerary({ preferences, context });
  const second = generateItinerary({ preferences, context });
  assert.deepEqual(first, second);
  assert.deepEqual(context, originalContext);
  assert.deepEqual(preferences, originalPreferences);
});
