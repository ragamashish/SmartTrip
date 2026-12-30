import test from "node:test";
import assert from "node:assert/strict";
import { calculateBudget } from "../../utils/budgetUtils.js";
import { createTripService } from "../../services/tripService.js";
import {
  ConflictServiceError,
  DependencyUnavailableServiceError,
  VersionConflictServiceError,
} from "../../services/serviceErrors.js";
import {
  InMemoryTripRepository,
  createTestPlanningContext,
  createTestPreferences,
  makeGeneratedResult,
  makeRecoveryResult,
  makeValidation,
} from "./testDoubles.js";

function testValidator({ itinerary, preferences, context, actualSpent = 0 }) {
  const budget = calculateBudget({ totalBudget: preferences.totalBudget, actualSpent, itinerary });
  const itineraryIsUnchanged = JSON.stringify(itinerary) ===
    JSON.stringify(context.currentTrip?.itinerary);
  const disruptedByWeather = context.activeDisruptions.some(
    (item) => item.type === "weather" && item.details.weatherCondition === "heavy_rain"
  ) && itineraryIsUnchanged;
  const infeasible = budget.projectedTotalCost > budget.totalBudget || disruptedByWeather;
  return makeValidation(!infeasible, [{
    code: budget.projectedTotalCost > budget.totalBudget
      ? "BUDGET_EXCEEDED"
      : "WEATHER_UNSUITABLE",
    constraintType: "hard",
    message: "Labeled test-double validation conflict",
    activityIds: [],
    dayNumbers: [],
  }]);
}

function makeService({ recover, validate = testValidator, generate } = {}) {
  const repository = new InMemoryTripRepository();
  let id = 0;
  const service = createTripService({
    repository,
    buildPlanningContext: async (trip) => createTestPlanningContext(trip),
    generate: generate ?? (({ preferences, context }) => makeGeneratedResult(preferences, context)),
    recover: recover ?? (({ trip }) => makeRecoveryResult(trip, true)),
    validate,
    clock: () => new Date("2099-01-05T12:00:00Z"),
    idGenerator: (prefix) => `${prefix}-TEST-${++id}`,
  });
  return { service, repository };
}

async function createTrip(service, overrides = {}) {
  return service.createTrip(createTestPreferences(overrides));
}

function weatherDisruption(overrides = {}) {
  return {
    type: "weather",
    source: "simulated",
    affectedActivityIds: [],
    affectedAttractionIds: [],
    date: "2099-01-10",
    startTime: "09:00",
    endTime: "18:00",
    details: { weatherCondition: "heavy_rain" },
    ...overrides,
  };
}

test("creates a persisted trip through the real generator and retrieves its public state", async () => {
  const { service, repository } = makeService({
    generate: undefined,
  });
  const trip = await createTrip(service);
  const retrieved = await service.getTrip(trip.tripId);

  assert.equal(trip.version, 1);
  assert.equal(trip.status, "feasible");
  assert.equal(trip.history[0].eventType, "trip_generated");
  assert.equal(trip.history[0].previousVersion, null);
  assert.equal(trip.history[0].newVersion, 1);
  assert.equal(trip.progress.currentTime, "09:00");
  assert.equal(trip.budget.actualSpent, 0);
  assert.ok(trip.validation.isFeasible);
  assert.equal(Object.hasOwn(retrieved, "_id"), false);
  assert.equal(Object.hasOwn(retrieved, "__v"), false);
  assert.ok(await repository.findByTripId(trip.tripId));
});

test("does not persist infeasible generation and reports structured details", async () => {
  const { service, repository } = makeService({
    generate: () => ({
      isFeasible: false,
      itinerary: [],
      budget: null,
      validation: makeValidation(false),
      searchLimitReached: true,
      explanation: "Labeled test-double infeasible generation",
    }),
  });
  await assert.rejects(createTrip(service), (error) => {
    assert.equal(error.statusCode, 422);
    assert.equal(error.code, "NO_FEASIBLE_ITINERARY");
    assert.equal(error.details.searchLimitReached, true);
    return true;
  });
  assert.equal(repository.trips.size, 0);
});

test("completion records actual cost, recalculates budget and rejects duplicate completion", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const activity = trip.itinerary[0].activities[0];
  const completed = await service.completeActivity({
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 1,
    actualCost: 175,
    completedDate: trip.itinerary[0].date,
    completedTime: activity.endTime,
  });

  assert.equal(completed.version, 2);
  assert.equal(completed.itinerary[0].activities[0].status, "completed");
  assert.equal(completed.itinerary[0].activities[0].actualCost, 175);
  assert.equal(completed.budget.actualSpent, 175);
  assert.equal(completed.budget.remainingBudget, trip.budget.totalBudget - 175);
  assert.equal(completed.history.at(-1).eventType, "activity_completed");
  assert.equal(completed.history.at(-1).details.actualCost, 175);
  await assert.rejects(service.completeActivity({
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 2,
    actualCost: 175,
    completedDate: trip.itinerary[0].date,
    completedTime: activity.endTime,
  }), (error) => error.code === "DUPLICATE_OPERATION");
});

test("a stale completion request does not alter spending or version", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const activity = trip.itinerary[0].activities[0];
  await service.completeActivity({
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 1,
    actualCost: 125,
    completedDate: trip.itinerary[0].date,
    completedTime: activity.endTime,
  });
  await assert.rejects(service.completeActivity({
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 1,
    actualCost: 125,
    completedDate: trip.itinerary[0].date,
    completedTime: activity.endTime,
  }), (error) => {
    assert.ok(error instanceof VersionConflictServiceError);
    assert.equal(error.details.currentVersion, 2);
    return true;
  });
  const latest = await service.getTrip(trip.tripId);
  assert.equal(latest.version, 2);
  assert.equal(latest.budget.actualSpent, 125);
});

test("unexpected expense is counted once and versioned with the disruption", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const result = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: {
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 300, reason: "Test expense" },
    },
  });
  assert.equal(result.trip.version, 2);
  assert.equal(result.trip.budget.actualSpent, 300);
  assert.equal(result.trip.disruptions.length, 1);
  assert.equal(result.trip.history.at(-1).details.amount, 300);
  assert.equal(result.recoveryRequired, false);

  await assert.rejects(service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: {
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 300, reason: "Retry" },
    },
  }), (error) => error.code === "VERSION_CONFLICT");
  assert.equal((await service.getTrip(trip.tripId)).budget.actualSpent, 300);
});

test("disruption is atomically committed before recovery computes a proposal", async () => {
  let repository;
  let observedCommittedDisruption = false;
  const { service, repository: testRepository } = makeService({
    recover: async ({ trip }) => {
      const persisted = await repository.findByTripId(trip.tripId);
      observedCommittedDisruption =
        persisted.version === trip.version &&
        persisted.disruptions.some((item) => item.disruptionId === trip.disruptions.at(-1).disruptionId);
      return makeRecoveryResult(trip, true);
    },
  });
  repository = testRepository;
  const trip = await createTrip(service);
  const result = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });

  assert.equal(observedCommittedDisruption, true);
  assert.equal(result.trip.version, 2);
  assert.equal(result.trip.status, "recovery_pending");
  assert.equal(result.proposal.status, "pending");
  assert.equal(result.proposal.baseVersion, result.trip.version);
  assert.equal(result.trip.history.at(-1).eventType, "recovery_proposed");
});

test("failed recovery stores explicit conflicts without replacing the committed itinerary", async () => {
  const { service } = makeService({
    recover: ({ trip }) => makeRecoveryResult(trip, false),
  });
  const trip = await createTrip(service);
  const result = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });

  assert.equal(result.trip.status, "no_feasible_recovery");
  assert.equal(result.trip.itinerary[0].activities[0].activityId, trip.itinerary[0].activities[0].activityId);
  assert.equal(result.proposal.status, "no_feasible_recovery");
  assert.equal(result.proposal.recoveryLevel, "none");
  assert.equal(result.proposal.proposedItinerary.length, 0);
  assert.equal(result.proposal.proposedBudget, null);
  assert.ok(result.proposal.validation.violations.length > 0);
  assert.equal(result.trip.history.at(-1).eventType, "recovery_failed");
});

test("acceptance commits a feasible current proposal and increments once", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const { proposal } = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });
  const accepted = await service.acceptRecovery({
    tripId: trip.tripId,
    proposalId: proposal.proposalId,
    expectedVersion: 2,
  });
  assert.equal(accepted.version, 3);
  assert.equal(accepted.recoveryProposals[0].status, "accepted");
  assert.equal(accepted.status, "feasible");
  assert.equal(accepted.history.at(-1).eventType, "recovery_accepted");
  assert.equal(accepted.history.at(-1).previousVersion, 2);
  assert.equal(accepted.history.at(-1).newVersion, 3);
  assert.equal(accepted.disruptions[0].status, "active");
});

test("rejection preserves itinerary and version while recording history", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const { proposal } = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });
  const rejected = await service.rejectRecovery({
    tripId: trip.tripId,
    proposalId: proposal.proposalId,
    expectedVersion: 2,
  });
  assert.equal(rejected.version, 2);
  assert.equal(rejected.recoveryProposals[0].status, "rejected");
  assert.equal(rejected.itinerary[0].activities[0].activityId, trip.itinerary[0].activities[0].activityId);
  assert.equal(rejected.disruptions[0].status, "active");
  assert.equal(rejected.history.at(-1).eventType, "recovery_rejected");
  assert.equal(rejected.history.at(-1).previousVersion, 2);
  assert.equal(rejected.history.at(-1).newVersion, 2);
});

test("a state mutation supersedes pending recovery and stale acceptance is rejected", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const { proposal } = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });
  const activity = (await service.getTrip(trip.tripId)).itinerary[1].activities[0];
  const changed = await service.completeActivity({
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 2,
    actualCost: 125,
    completedDate: "2099-01-11",
    completedTime: activity.endTime,
  });
  assert.equal(changed.recoveryProposals[0].status, "superseded");
  assert.equal(changed.version, 3);
  await assert.rejects(service.acceptRecovery({
    tripId: trip.tripId,
    proposalId: proposal.proposalId,
    expectedVersion: 3,
  }), (error) => error.code === "INVALID_PROPOSAL_STATUS");
});

test("retry recovery creates a proposal without a version increment", async () => {
  const { service } = makeService({
    validate: ({ itinerary, preferences, context, actualSpent }) => {
      if (context.currentTrip?.budget.actualSpent > preferences.totalBudget) {
        return makeValidation(false, [{
          code: "BUDGET_EXCEEDED",
          constraintType: "hard",
          message: "Labeled retry test conflict",
          activityIds: [],
          dayNumbers: [],
        }]);
      }
      return testValidator({ itinerary, preferences, context, actualSpent });
    },
  });
  const trip = await createTrip(service);
  await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: {
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 20000, reason: "Test retry overrun" },
    },
  });
  const retried = await service.retryRecovery({
    tripId: trip.tripId,
    expectedVersion: 2,
  });
  assert.equal(retried.trip.version, 2);
  assert.equal(retried.proposal.baseVersion, 2);
  assert.equal(retried.proposal.status, "pending");
});

test("retry returns no proposal when revalidation finds no recovery need", async () => {
  const { service, repository } = makeService();
  const trip = await createTrip(service);
  const result = await service.retryRecovery({
    tripId: trip.tripId,
    expectedVersion: 1,
  });
  assert.equal(result.recoveryRequired, false);
  assert.equal(result.proposal, null);
  assert.equal(result.trip.version, 1);
  assert.equal((await repository.findByTripId(trip.tripId)).recoveryProposals.length, 0);
});

test("retry revalidates without inventing a disruption when the trip has no disruption history", async () => {
  let recoverCalled = false;
  const { service, repository } = makeService({
    validate: () => makeValidation(false, [{
      code: "BUDGET_EXCEEDED",
      constraintType: "hard",
      message: "Labeled retry test conflict",
      activityIds: [],
      dayNumbers: [],
    }]),
    recover: () => {
      recoverCalled = true;
      return makeRecoveryResult(null, false);
    },
  });
  const trip = await createTrip(service);
  await assert.rejects(
    service.retryRecovery({ tripId: trip.tripId, expectedVersion: 1 }),
    (error) => error.code === "INVALID_TRIP_STATE"
  );
  const persisted = await repository.findByTripId(trip.tripId);
  assert.equal(persisted.version, 1);
  assert.deepEqual(persisted.disruptions, []);
  assert.deepEqual(persisted.recoveryProposals, []);
  assert.equal(recoverCalled, false);
});

test("sequential disruptions retain prior conditions and supersede the prior proposal", async () => {
  const { service } = makeService();
  const trip = await createTrip(service);
  const first = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });
  const second = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 2,
    disruption: weatherDisruption({
      date: "2099-01-11",
      details: { weatherCondition: "heavy_rain" },
    }),
  });
  assert.equal(second.trip.version, 3);
  assert.equal(second.trip.disruptions.length, 2);
  assert.equal(second.trip.recoveryProposals[0].status, "superseded");
  assert.equal(second.proposal.baseVersion, 3);
  assert.notEqual(first.proposal.proposalId, second.proposal.proposalId);
  assert.equal(second.trip.history.filter((event) => event.eventType === "disruption_applied").length, 2);
});

test("concurrent completions using one version commit only once in the test repository", async () => {
  const { service, repository } = makeService();
  const trip = await createTrip(service);
  const activity = trip.itinerary[0].activities[0];
  const input = {
    tripId: trip.tripId,
    activityId: activity.activityId,
    expectedVersion: 1,
    actualCost: 125,
    completedDate: trip.itinerary[0].date,
    completedTime: activity.endTime,
  };
  const results = await Promise.allSettled([
    service.completeActivity(input),
    service.completeActivity(input),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  const persisted = await repository.findByTripId(trip.tripId);
  assert.equal(persisted.version, 2);
  assert.equal(persisted.budget.actualSpent, 125);
  assert.equal(persisted.history.filter((event) => event.eventType === "activity_completed").length, 1);
});

test("fixed and completed activities cannot be altered by proposal acceptance", async () => {
  let customRecovery = null;
  const { service } = makeService({
    recover: ({ trip }) => customRecovery(trip),
  });
  const trip = await createTrip(service);
  const firstActivity = trip.itinerary[0].activities[0];
  await service.completeActivity({
    tripId: trip.tripId,
    activityId: firstActivity.activityId,
    expectedVersion: 1,
    actualCost: 125,
    completedDate: trip.itinerary[0].date,
    completedTime: firstActivity.endTime,
  });
  customRecovery = (current) => {
    const result = makeRecoveryResult(current, true);
    result.proposedItinerary[0].activities[0].startTime = "10:15";
    result.proposedItinerary[0].activities[0].endTime = "11:15";
    return result;
  };
  const applied = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 2,
    disruption: weatherDisruption(),
  });
  await assert.rejects(service.acceptRecovery({
    tripId: trip.tripId,
    proposalId: applied.proposal.proposalId,
    expectedVersion: 3,
  }), (error) => error.code === "INVALID_PROPOSAL_STATUS");
});

test("recovery acceptance preserves fixed commitment schedule and cost", async () => {
  const commitment = {
    commitmentId: "FIX001",
    title: "Test fixed commitment",
    attractionId: null,
    date: "2099-01-10",
    startTime: "12:00",
    endTime: "13:00",
    location: { latitude: 17.4, longitude: 78.5 },
    estimatedCost: 250,
  };
  const { service } = makeService({
    generate: ({ preferences, context }) => {
      const generated = makeGeneratedResult(preferences, context);
      generated.itinerary[0].activities.push({
        activityId: "ACT-FIX001",
        type: "commitment",
        attractionId: null,
        commitmentId: commitment.commitmentId,
        name: commitment.title,
        location: { ...commitment.location },
        startTime: commitment.startTime,
        endTime: commitment.endTime,
        durationMinutes: 60,
        estimatedCost: commitment.estimatedCost,
        actualCost: null,
        travelFromPrevious: {
          durationMinutes: 15,
          distanceKm: 3,
          estimatedCost: 25,
          source: "estimated",
        },
        status: "upcoming",
        isFixed: true,
        crowdLevel: null,
        crowdSource: null,
        weatherCondition: null,
        weatherSource: "unavailable",
        completedAt: null,
      });
      return generated;
    },
    recover: ({ trip: current }) => {
      const result = makeRecoveryResult(current, true);
      const fixed = result.proposedItinerary[0].activities.find(
        (activity) => activity.commitmentId === commitment.commitmentId
      );
      fixed.startTime = "12:15";
      fixed.endTime = "13:15";
      return result;
    },
  });
  const trip = await createTrip(service, { fixedCommitments: [commitment] });
  const applied = await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: weatherDisruption(),
  });
  await assert.rejects(service.acceptRecovery({
    tripId: trip.tripId,
    proposalId: applied.proposal.proposalId,
    expectedVersion: 2,
  }), (error) => error.code === "INVALID_PROPOSAL_STATUS");
});

test("missing Person 3 planning context fails explicitly instead of using fabricated data", async () => {
  const service = createTripService({
    repository: new InMemoryTripRepository(),
    buildPlanningContext: async () => {
      throw new DependencyUnavailableServiceError("Test providers unavailable");
    },
  });
  await assert.rejects(createTrip(service), (error) => {
    assert.equal(error.statusCode, 503);
    assert.equal(error.code, "DEPENDENCY_UNAVAILABLE");
    return true;
  });
});

test("malformed service arguments return structured validation errors", async () => {
  const { service } = makeService();
  await assert.rejects(service.applyDisruption(null), (error) => {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, "VALIDATION_ERROR");
    return true;
  });
  await assert.rejects(service.acceptRecovery(undefined), (error) => {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, "VALIDATION_ERROR");
    return true;
  });
});

test("a missing trip is reported as a structured not-found service error", async () => {
  const { service } = makeService();
  await assert.rejects(service.getTrip("TRIP-MISSING"), (error) => {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, "TRIP_NOT_FOUND");
    return true;
  });
});

test("retry cannot replace a concurrently created pending proposal", async () => {
  const { service } = makeService({
    recover: async ({ trip }) => {
      await Promise.resolve();
      return makeRecoveryResult(trip, true);
    },
    validate: ({ itinerary, preferences, context, actualSpent }) => {
      if (context.activeDisruptions.some((item) => item.type === "unexpected_expense")) {
        return makeValidation(false, [{
          code: "BUDGET_EXCEEDED",
          constraintType: "hard",
          message: "Labeled concurrent retry conflict",
          activityIds: [],
          dayNumbers: [],
        }]);
      }
      return testValidator({ itinerary, preferences, context, actualSpent });
    },
  });
  const trip = await createTrip(service);
  await service.applyDisruption({
    tripId: trip.tripId,
    expectedVersion: 1,
    disruption: {
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 1, reason: "Force test retry" },
    },
  });
  const results = await Promise.allSettled([
    service.retryRecovery({ tripId: trip.tripId, expectedVersion: 2 }),
    service.retryRecovery({ tripId: trip.tripId, expectedVersion: 2 }),
  ]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.ok(
    results.some((item) => item.status === "rejected" &&
      item.reason instanceof ConflictServiceError)
  );
  const latest = await service.getTrip(trip.tripId);
  assert.equal(latest.recoveryProposals.filter((item) => item.status === "pending").length, 1);
  assert.equal(latest.version, 2);
});
