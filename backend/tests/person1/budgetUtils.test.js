import test from "node:test";
import assert from "node:assert/strict";

import { calculateBudget } from "../../utils/budgetUtils.js";

const day = (activities) => ({ dayNumber: 1, date: "2027-01-10", activities });
const activity = (overrides = {}) => ({
  activityId: "ACT001",
  status: "upcoming",
  estimatedCost: 100,
  actualCost: null,
  travelFromPrevious: {
    durationMinutes: 20,
    distanceKm: 3,
    estimatedCost: 30,
    source: "estimated",
  },
  ...overrides,
});

test("calculates every shared budget field including inbound travel", () => {
  assert.deepEqual(
    calculateBudget({
      totalBudget: 500,
      actualSpent: 80,
      itinerary: [day([activity()])],
    }),
    {
      totalBudget: 500,
      actualSpent: 80,
      remainingBudget: 420,
      estimatedRemainingCost: 130,
      projectedTotalCost: 210,
      budgetBuffer: 290,
    }
  );
});

test("excludes completed and cancelled estimates without double-counting actualCost", () => {
  const result = calculateBudget({
    totalBudget: 500,
    actualSpent: 175,
    itinerary: [
      day([
        activity({ status: "completed", estimatedCost: 100, actualCost: 125 }),
        activity({ activityId: "ACT002", status: "cancelled" }),
        activity({ activityId: "ACT003", status: "disrupted", estimatedCost: 60 }),
      ]),
    ],
  });
  assert.equal(result.estimatedRemainingCost, 90);
  assert.equal(result.projectedTotalCost, 265);
  assert.equal(result.actualSpent, 175);
});

test("preserves negative remaining budget and buffer after an overrun", () => {
  const result = calculateBudget({
    totalBudget: 100,
    actualSpent: 140,
    itinerary: [day([activity({ status: "completed" })])],
  });
  assert.equal(result.remainingBudget, -40);
  assert.equal(result.estimatedRemainingCost, 0);
  assert.equal(result.projectedTotalCost, 140);
  assert.equal(result.budgetBuffer, -40);
});

test("does not mutate the itinerary", () => {
  const itinerary = [day([activity()])];
  const before = structuredClone(itinerary);
  calculateBudget({ totalBudget: 500, actualSpent: 0, itinerary });
  assert.deepEqual(itinerary, before);
});

test("rejects invalid budget values and incomplete active travel estimates", () => {
  assert.throws(
    () => calculateBudget({ totalBudget: 0, actualSpent: 0, itinerary: [] }),
    RangeError
  );
  assert.throws(
    () => calculateBudget({ totalBudget: 100, actualSpent: -1, itinerary: [] }),
    TypeError
  );
  assert.throws(
    () =>
      calculateBudget({
        totalBudget: 100,
        actualSpent: 0,
        itinerary: [day([activity({ travelFromPrevious: null })])],
      }),
    TypeError
  );
});
