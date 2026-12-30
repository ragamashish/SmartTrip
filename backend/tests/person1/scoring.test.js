import test from "node:test";
import assert from "node:assert/strict";

import { scoreAttraction, scoreItinerary } from "../../algorithms/scoring.js";
import {
  createActivity,
  createContext,
  createDay,
  createPreferences,
} from "./algorithmFixtures.js";

function score(attraction, preferences = createPreferences(), context = createContext()) {
  return scoreAttraction({
    attraction,
    preferences,
    date: "2099-01-10",
    startTime: "10:00",
    context,
    previousLocationId: "START",
  });
}

test("scores matching interests higher than non-matching interests", () => {
  const context = createContext();
  const heritage = score(context.attractions[0], createPreferences(), context);
  const museum = score(
    context.attractions[1],
    createPreferences({ interests: ["heritage"] }),
    context
  );
  assert.ok(heritage.breakdown.interestScore > museum.breakdown.interestScore);
});

test("normalizes every returned score component and total to zero through one", () => {
  const result = score(createContext().attractions[0]);
  assert.ok(result.totalScore >= 0 && result.totalScore <= 1);
  for (const component of Object.values(result.breakdown)) {
    assert.ok(component >= 0 && component <= 1);
  }
});

test("uses weather suitability and crowd preference in their normalized components", () => {
  const context = createContext();
  const attraction = context.attractions[0];
  const suitable = score(attraction, createPreferences({ crowdTolerance: "low" }), context);
  context.weatherForecast = context.weatherForecast.map((forecast) =>
    forecast.date === "2099-01-10"
      ? { ...forecast, condition: "rain" }
      : forecast
  );
  context.crowdEstimates = context.crowdEstimates.map((estimate) =>
    estimate.attractionId === "HYD001"
      ? { ...estimate, crowdLevel: "high" }
      : estimate
  );
  const adverse = score(attraction, createPreferences({ crowdTolerance: "low" }), context);
  assert.equal(suitable.breakdown.weatherScore, 1);
  assert.equal(adverse.breakdown.weatherScore, 0);
  assert.ok(adverse.breakdown.crowdScore < suitable.breakdown.crowdScore);
});

test("normalizes travel efficiency and budget efficiency", () => {
  const context = createContext();
  const attraction = context.attractions[0];
  const route = context.travelMatrix.START.HYD001;
  route.durationMinutes = 0;
  route.estimatedCost = 0;
  const efficient = score(attraction, createPreferences({ totalBudget: 1000 }), context);
  route.durationMinutes = 120;
  route.estimatedCost = 500;
  const inefficient = score(attraction, createPreferences({ totalBudget: 1000 }), context);
  assert.equal(efficient.breakdown.travelScore, 1);
  assert.equal(inefficient.breakdown.travelScore, 0);
  assert.ok(efficient.breakdown.budgetScore > inefficient.breakdown.budgetScore);
});

test("includes the approved popularity weight in totalScore", () => {
  const context = createContext();
  const lowPopularity = { ...context.attractions[0], popularityScore: 0 };
  const highPopularity = { ...context.attractions[0], popularityScore: 100 };
  const difference =
    score(highPopularity, createPreferences(), context).totalScore -
    score(lowPopularity, createPreferences(), context).totalScore;
  assert.ok(Math.abs(difference - 0.05) < 1e-12);
});

test("uses neutral defaults for missing optional data and stays deterministic", () => {
  const context = createContext({
    weatherForecast: [],
    crowdEstimates: [],
    travelMatrix: {},
  });
  const preferences = createPreferences();
  const result = score(context.attractions[0], preferences, context);
  assert.equal(result.breakdown.weatherScore, 0.5);
  assert.equal(result.breakdown.crowdScore, 0.5);
  assert.equal(result.breakdown.travelScore, 0.5);
  assert.equal(result.breakdown.budgetScore, 0.5);
  assert.deepEqual(result, score(context.attractions[0], preferences, context));
});

test("does not score an empty itinerary above a non-empty itinerary", () => {
  const context = createContext();
  const preferences = createPreferences();
  const empty = scoreItinerary({
    itinerary: [],
    preferences,
    context,
    mode: "generation",
  });
  const oneActivity = scoreItinerary({
    itinerary: [
      createDay(1, [createActivity(context.attractions[0])]),
      createDay(2, []),
    ],
    preferences,
    context,
    mode: "generation",
  });
  const twoActivities = scoreItinerary({
    itinerary: [
      createDay(1, [createActivity(context.attractions[0])]),
      createDay(2, [createActivity(context.attractions[1])]),
    ],
    preferences,
    context,
    mode: "generation",
  });
  assert.equal(empty.totalScore, 0);
  assert.ok(oneActivity.totalScore > empty.totalScore);
  assert.ok(twoActivities.totalScore > oneActivity.totalScore);
});

test("keeps stable results for equal candidate scores and supports both modes", () => {
  const context = createContext();
  const itinerary = [
    createDay(1, [createActivity(context.attractions[0])]),
    createDay(2, [createActivity(context.attractions[1])]),
  ];
  const generation = scoreItinerary({
    itinerary,
    preferences: createPreferences(),
    context,
    mode: "generation",
  });
  const recovery = scoreItinerary({
    itinerary,
    preferences: createPreferences(),
    context,
    mode: "recovery",
  });
  assert.deepEqual(generation, recovery);
  assert.deepEqual(
    generation,
    scoreItinerary({
      itinerary,
      preferences: createPreferences(),
      context,
      mode: "generation",
    })
  );
  assert.throws(
    () =>
      scoreItinerary({
        itinerary,
        preferences: createPreferences(),
        context,
        mode: "unsupported",
      }),
    TypeError
  );
});
