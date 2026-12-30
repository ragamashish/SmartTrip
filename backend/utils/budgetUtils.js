const ACTIVE_STATUSES = new Set(["upcoming", "disrupted"]);
const KNOWN_STATUSES = new Set([
  "upcoming",
  "completed",
  "disrupted",
  "cancelled",
]);

function assertNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
}

function getEstimatedRemainingCost(itinerary) {
  if (!Array.isArray(itinerary)) {
    throw new TypeError("itinerary must be an array of day objects");
  }

  let total = 0;
  for (const day of itinerary) {
    if (!day || typeof day !== "object" || !Array.isArray(day.activities)) {
      throw new TypeError("each itinerary day must contain an activities array");
    }

    for (const activity of day.activities) {
      if (!activity || typeof activity !== "object") {
        throw new TypeError("each activity must be an object");
      }
      if (!KNOWN_STATUSES.has(activity.status)) {
        throw new TypeError(`unknown activity status: ${activity.status}`);
      }
      if (!ACTIVE_STATUSES.has(activity.status)) {
        continue;
      }

      assertNonNegativeInteger(activity.estimatedCost, "activity.estimatedCost");
      const travel = activity.travelFromPrevious;
      if (!travel || typeof travel !== "object") {
        throw new TypeError(
          "active activities require a travelFromPrevious estimate for budget calculation"
        );
      }
      assertNonNegativeInteger(
        travel.estimatedCost,
        "activity.travelFromPrevious.estimatedCost"
      );

      total += activity.estimatedCost + travel.estimatedCost;
    }
  }

  return total;
}

/**
 * Calculates the shared budget fields without changing the itinerary or recording expenses.
 * Completed expenses must already be included in actualSpent.
 * @param {{totalBudget: number, actualSpent: number, itinerary: object[]}} input
 * @returns {{totalBudget: number, actualSpent: number, remainingBudget: number, estimatedRemainingCost: number, projectedTotalCost: number, budgetBuffer: number}}
 */
export function calculateBudget({ totalBudget, actualSpent, itinerary }) {
  assertNonNegativeInteger(totalBudget, "totalBudget");
  if (totalBudget === 0) {
    throw new RangeError("totalBudget must be greater than zero");
  }
  assertNonNegativeInteger(actualSpent, "actualSpent");

  const estimatedRemainingCost = getEstimatedRemainingCost(itinerary);
  const remainingBudget = totalBudget - actualSpent;
  const projectedTotalCost = actualSpent + estimatedRemainingCost;

  return {
    totalBudget,
    actualSpent,
    remainingBudget,
    estimatedRemainingCost,
    projectedTotalCost,
    budgetBuffer: totalBudget - projectedTotalCost,
  };
}
