import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import Trip from "../../models/Trip.js";
import { TripRepository } from "../../services/tripRepository.js";
import { createTripService } from "../../services/tripService.js";
import { calculateBudget } from "../../utils/budgetUtils.js";
import {
  createTestPlanningContext,
  createTestPreferences,
  makeGeneratedResult,
} from "./testDoubles.js";

const TEST_DATABASE_NAME = "smarttrip_test";
const isAuthorized =
  process.env.ALLOW_MONGODB_INTEGRATION_TESTS === "true" &&
  typeof process.env.MONGODB_TEST_URI === "string" &&
  process.env.MONGODB_TEST_URI.trim().length > 0 &&
  process.env.MONGODB_TEST_DATABASE_NAME === TEST_DATABASE_NAME;

function createTripDocument(tripId) {
  const preferences = createTestPreferences();
  const generated = makeGeneratedResult(
    preferences,
    createTestPlanningContext()
  );
  const createdAt = new Date("2098-12-01T00:00:00.000Z");
  return {
    tripId,
    version: 1,
    status: "feasible",
    preferences,
    itinerary: generated.itinerary,
    budget: generated.budget,
    progress: {
      currentDayNumber: 1,
      currentDate: preferences.startDate,
      currentTime: preferences.dailyStartTime,
      currentLocation: preferences.startLocation,
    },
    disruptions: [],
    recoveryProposals: [],
    history: [{
      eventId: `${tripId}-GENERATED`,
      eventType: "trip_generated",
      previousVersion: null,
      newVersion: 1,
      referenceId: tripId,
      details: {},
      createdAt,
    }],
    validation: generated.validation,
  };
}

test("live MongoDB persistence and single-document CAS integration", {
  skip: isAuthorized
    ? false
    : "requires explicit opt-in, MONGODB_TEST_URI, and MONGODB_TEST_DATABASE_NAME=smarttrip_test",
}, async () => {
  const connection = await mongoose.createConnection(
    process.env.MONGODB_TEST_URI,
    {
      dbName: TEST_DATABASE_NAME,
      serverSelectionTimeoutMS: 5000,
    }
  ).asPromise();
  const modelName = `TripIntegration${Date.now()}`;
  const model = connection.model(modelName, Trip.schema, "trips");
  const repository = new TripRepository({ model });
  const tripId = `TRIP-MONGO-INT-${randomUUID()}`;

  try {
    await model.init();
    const created = await repository.create(createTripDocument(tripId));
    const independentService = createTripService({ repository });
    const reread = await independentService.getTrip(tripId);
    assert.equal(reread.tripId, tripId);
    assert.equal(reread.version, 1);

    const activityId = reread.itinerary[0].activities[0].activityId;
    const updatedItinerary = structuredClone(reread.itinerary);
    updatedItinerary[0].activities[0].status = "completed";
    updatedItinerary[0].activities[0].actualCost = 25;
    updatedItinerary[0].activities[0].completedAt = new Date();
    const updatedBudget = calculateBudget({
      totalBudget: reread.preferences.totalBudget,
      actualSpent: 25,
      itinerary: updatedItinerary,
    });
    const completionHistory = {
      eventId: `${tripId}-COMPLETED`,
      eventType: "activity_completed",
      previousVersion: 1,
      newVersion: 2,
      referenceId: activityId,
      details: { actualCost: 25 },
      createdAt: new Date(),
    };
    const completionUpdate = {
      tripId,
      expectedVersion: 1,
      filter: {
        itinerary: {
          $elemMatch: {
            activities: {
              $elemMatch: { activityId, status: "upcoming" },
            },
          },
        },
      },
      set: { itinerary: updatedItinerary, budget: updatedBudget },
      historyEvent: completionHistory,
      incrementVersion: true,
    };
    const completionResults = await Promise.all([
      repository.updateConditionally(completionUpdate),
      repository.updateConditionally(completionUpdate),
    ]);
    assert.equal(completionResults.filter(Boolean).length, 1);
    let persisted = await repository.findByTripId(tripId);
    assert.equal(persisted.version, 2);
    assert.equal(
      persisted.history.filter((event) => event.eventType === "activity_completed").length,
      1
    );

    const proposalId = `${tripId}-RECOVERY`;
    const proposal = {
      proposalId,
      tripId,
      baseVersion: 2,
      disruptionId: null,
      recoveryLevel: "local",
      status: "pending",
      isFeasible: true,
      proposedItinerary: persisted.itinerary,
      proposedBudget: persisted.budget,
      validation: persisted.validation,
      changes: [],
      preservationRate: null,
      replanningTimeMs: 1,
      attemptedLevels: ["local"],
      searchLimitReached: false,
      explanation: "Labeled MongoDB persistence test proposal",
      createdAt: new Date(),
      decidedAt: null,
    };
    const proposalStored = await repository.updateConditionally({
      tripId,
      expectedVersion: 2,
      set: { recoveryProposals: [proposal] },
      historyEvent: {
        eventId: `${tripId}-PROPOSED`,
        eventType: "recovery_proposed",
        previousVersion: 2,
        newVersion: 2,
        referenceId: proposalId,
        details: {},
        createdAt: new Date(),
      },
    });
    assert.ok(proposalStored);

    const acceptedProposal = { ...proposal, status: "accepted", decidedAt: new Date() };
    const acceptanceUpdate = {
      tripId,
      expectedVersion: 2,
      filter: {
        recoveryProposals: {
          $elemMatch: {
            proposalId,
            status: "pending",
            baseVersion: 2,
            isFeasible: true,
          },
        },
      },
      set: { recoveryProposals: [acceptedProposal] },
      historyEvent: {
        eventId: `${tripId}-ACCEPTED`,
        eventType: "recovery_accepted",
        previousVersion: 2,
        newVersion: 3,
        referenceId: proposalId,
        details: {},
        createdAt: new Date(),
      },
      incrementVersion: true,
    };
    const acceptanceResults = await Promise.all([
      repository.updateConditionally(acceptanceUpdate),
      repository.updateConditionally(acceptanceUpdate),
    ]);
    assert.equal(acceptanceResults.filter(Boolean).length, 1);
    persisted = await repository.findByTripId(tripId);
    assert.equal(persisted.version, 3);
    assert.equal(
      persisted.history.filter((event) => event.eventType === "recovery_accepted").length,
      1
    );

    const disruptions = ["weather", "unexpected_expense"];
    for (const [index, type] of disruptions.entries()) {
      const currentVersion = 3 + index;
      const disruption = {
        disruptionId: `${tripId}-DIS-${index + 1}`,
        type,
        source: "user_reported",
        affectedActivityIds: [],
        affectedAttractionIds: [],
        date: null,
        startTime: null,
        endTime: null,
        details: type === "weather"
          ? { weatherCondition: "heavy_rain" }
          : { amount: 10, reason: "Labeled MongoDB persistence test" },
        status: "active",
        createdAt: new Date(),
      };
      const current = await repository.findByTripId(tripId);
      const nextDisruptions = [...current.disruptions, disruption];
      const persistedDisruption = await repository.updateConditionally({
        tripId,
        expectedVersion: currentVersion,
        set: { disruptions: nextDisruptions },
        historyEvent: {
          eventId: `${tripId}-DIS-HISTORY-${index + 1}`,
          eventType: "disruption_applied",
          previousVersion: currentVersion,
          newVersion: currentVersion + 1,
          referenceId: disruption.disruptionId,
          details: {},
          createdAt: new Date(),
        },
        incrementVersion: true,
      });
      assert.ok(persistedDisruption);
    }
    persisted = await repository.findByTripId(tripId);
    assert.equal(persisted.version, 5);
    assert.equal(persisted.disruptions.length, 2);
    assert.deepEqual(
      persisted.disruptions.map((item) => item.disruptionId),
      [`${tripId}-DIS-1`, `${tripId}-DIS-2`]
    );
    assert.equal(
      persisted.history.filter((event) => event.eventType === "disruption_applied").length,
      2
    );
    assert.equal(created.tripId, tripId);
  } finally {
    await model.deleteOne({ tripId });
    await connection.close();
  }
});
