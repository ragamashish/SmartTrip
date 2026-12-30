import test from "node:test";
import assert from "node:assert/strict";
import Trip from "../../models/Trip.js";
import {
  createTestPreferences,
  createTestPlanningContext,
  makeGeneratedResult,
} from "./testDoubles.js";

function validDocument() {
  const preferences = createTestPreferences();
  const generated = makeGeneratedResult(
    preferences,
    createTestPlanningContext()
  );
  const now = new Date("2099-01-01T00:00:00Z");
  return {
    tripId: "TRIP-MODEL-001",
    version: 1,
    status: "feasible",
    preferences,
    itinerary: generated.itinerary,
    budget: {
      ...generated.budget,
      actualSpent: 20000,
      remainingBudget: -10000,
      projectedTotalCost: 20260,
      budgetBuffer: -10260,
    },
    progress: {
      currentDayNumber: 1,
      currentDate: preferences.startDate,
      currentTime: preferences.dailyStartTime,
      currentLocation: preferences.startLocation,
    },
    disruptions: [{
      disruptionId: "DIS-MODEL-001",
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 20000, reason: "Test overspend" },
      status: "active",
      createdAt: now,
    }],
    recoveryProposals: [],
    history: [{
      eventId: "EVT-MODEL-001",
      eventType: "trip_generated",
      previousVersion: null,
      newVersion: 1,
      referenceId: "TRIP-MODEL-001",
      details: {},
      createdAt: now,
    }],
    validation: {
      isFeasible: false,
      applicableHardConstraints: 1,
      satisfiedHardConstraints: 0,
      hardViolationCount: 1,
      constraintSatisfactionRate: 0,
      violations: [{
        code: "BUDGET_EXCEEDED",
        constraintType: "hard",
        message: "Test overspend",
        activityIds: [],
        dayNumbers: [],
      }],
      warnings: [],
    },
  };
}

test("Trip model validates complete contracted fields and permits negative budget remainders", async () => {
  const trip = new Trip(validDocument());
  await trip.validate();
  const publicTrip = trip.toJSON();
  assert.equal(publicTrip.budget.remainingBudget, -10000);
  assert.equal(publicTrip.budget.budgetBuffer, -10260);
  assert.equal(publicTrip.tripId, "TRIP-MODEL-001");
  assert.equal(Object.hasOwn(publicTrip, "_id"), false);
  assert.equal(Object.hasOwn(publicTrip, "__v"), false);
  assert.equal(Trip.collection.collectionName, "trips");
});

test("Trip model rejects missing required state and unsupported enums", async () => {
  const invalid = validDocument();
  delete invalid.progress;
  invalid.status = "unknown";
  const trip = new Trip(invalid);
  await assert.rejects(trip.validate(), (error) => {
    assert.equal(error.name, "ValidationError");
    assert.ok(error.errors.progress);
    assert.ok(error.errors.status);
    return true;
  });
});

test("completed activities require actual cost and internal Mongo identifiers are not serialized", async () => {
  const invalid = validDocument();
  invalid.itinerary[0].activities[0].status = "completed";
  invalid.itinerary[0].activities[0].actualCost = null;
  const trip = new Trip(invalid);
  await assert.rejects(trip.validate(), (error) => {
    assert.equal(error.name, "ValidationError");
    assert.ok(error.errors["itinerary.0.activities.0.actualCost"]);
    return true;
  });
  trip._id = "internal-only";
  trip.__v = 4;
  assert.equal(Object.hasOwn(trip.toObject(), "_id"), false);
  assert.equal(Object.hasOwn(trip.toObject(), "__v"), false);
});

test("nullable proposal, disruption and validation fields satisfy their contract", async () => {
  const document = validDocument();
  document.validation.constraintSatisfactionRate = null;
  document.disruptions[0].details = {
    amount: 20000,
    reason: "Test overspend",
    weatherCondition: null,
    crowdLevel: null,
    isAvailable: null,
    wheelchairAccessible: null,
    lowWalkingRequired: null,
  };
  document.recoveryProposals = [{
    proposalId: "REC-MODEL-001",
    tripId: document.tripId,
    baseVersion: 1,
    disruptionId: null,
    recoveryLevel: "none",
    status: "no_feasible_recovery",
    isFeasible: false,
    proposedItinerary: [],
    proposedBudget: null,
    validation: {
      ...document.validation,
      constraintSatisfactionRate: null,
    },
    changes: [{
      changeType: "removed",
      oldActivityId: "ACT-HYD001",
      newActivityId: null,
      oldDayNumber: 1,
      newDayNumber: null,
      oldStartTime: "10:00",
      newStartTime: null,
      reason: "Labeled test proposal",
    }],
    preservationRate: null,
    replanningTimeMs: 1,
    attemptedLevels: ["local", "same_day", "cross_day"],
    searchLimitReached: false,
    explanation: "Labeled test failure",
    createdAt: new Date("2099-01-01T00:00:00Z"),
    decidedAt: null,
  }];
  const trip = new Trip(document);
  await trip.validate();
  assert.equal(trip.recoveryProposals[0].disruptionId, null);
  assert.equal(trip.recoveryProposals[0].changes[0].newDayNumber, null);
});

test("Trip model rejects duplicate public activity identifiers", async () => {
  const document = validDocument();
  document.itinerary[1].activities[0].activityId =
    document.itinerary[0].activities[0].activityId;
  const trip = new Trip(document);
  await assert.rejects(trip.validate(), (error) => {
    assert.equal(error.name, "ValidationError");
    assert.ok(error.errors.itinerary);
    return true;
  });
});
