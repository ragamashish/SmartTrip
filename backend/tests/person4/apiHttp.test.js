import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../../app.js";
import { createProductionDependencies } from "../../config/dependencies.js";
import { VersionConflictServiceError } from "../../services/serviceErrors.js";
import {
  createHttpTestDependencies,
  createHttpTestTripService,
  httpTestTrip,
  requestJson,
  withHttpServer,
} from "./httpTestHelpers.js";
import { createTestPlanningContext } from "./testDoubles.js";

const silentLogger = {
  error() {},
  info() {},
};

const validPreferences = {
  city: "Hyderabad",
  startDate: "2099-01-10",
  numberOfDays: 2,
  totalBudget: 5000,
  interests: ["heritage", "museum"],
  dailyStartTime: "09:00",
  dailyEndTime: "18:00",
  startLocation: { latitude: 17.385, longitude: 78.4867 },
  accessibilityRequirements: {
    wheelchairAccessible: false,
    lowWalkingRequired: false,
  },
  crowdTolerance: "medium",
  crowdConstraintMandatory: false,
  weatherConstraintMandatory: true,
  fixedCommitments: [],
};

const validDisruption = {
  expectedVersion: 1,
  type: "weather",
  source: "simulated",
  affectedActivityIds: [],
  affectedAttractionIds: [],
  date: "2099-01-10",
  startTime: "10:00",
  endTime: "15:00",
  details: { weatherCondition: "heavy_rain" },
};

async function createTestApp({ dependencies, tripService } = {}) {
  return createApp({
    dependencies: dependencies ?? createHttpTestDependencies(),
    tripService: tripService ?? createHttpTestTripService(),
    logger: silentLogger,
  });
}

test("all twelve contracted endpoints use their request and response envelopes", async () => {
  const calls = [];
  const tripService = createHttpTestTripService({
    createTrip: async (preferences) => {
      calls.push(["createTrip", preferences]);
      return httpTestTrip;
    },
    getTrip: async (tripId) => {
      calls.push(["getTrip", tripId]);
      return httpTestTrip;
    },
    completeActivity: async (input) => {
      calls.push(["completeActivity", input]);
      return httpTestTrip;
    },
    applyDisruption: async (input) => {
      calls.push(["applyDisruption", input]);
      return {
        trip: httpTestTrip,
        recoveryRequired: true,
        proposal: { proposalId: "REC-HTTP-001", isFeasible: true },
      };
    },
    retryRecovery: async (input) => {
      calls.push(["retryRecovery", input]);
      return {
        trip: httpTestTrip,
        recoveryRequired: true,
        proposal: { proposalId: "REC-HTTP-001", isFeasible: true },
      };
    },
    acceptRecovery: async (input) => {
      calls.push(["acceptRecovery", input]);
      return httpTestTrip;
    },
    rejectRecovery: async (input) => {
      calls.push(["rejectRecovery", input]);
      return httpTestTrip;
    },
  });
  const app = await createTestApp({ tripService });

  await withHttpServer(app, async (baseUrl) => {
    const health = await requestJson(baseUrl, "/api/health");
    assert.equal(health.response.status, 200);
    assert.equal(health.body.status, "healthy");

    const attractions = await requestJson(
      baseUrl,
      "/api/attractions?category=heritage&wheelchairAccessible=false"
    );
    assert.equal(attractions.response.status, 200);
    assert.equal(attractions.body.data.count, 1);
    assert.equal(
      attractions.body.data.attractions[0].accessibility.wheelchairAccessible,
      false
    );

    const generated = await requestJson(baseUrl, "/api/trips/generate", {
      method: "POST",
      body: validPreferences,
    });
    assert.equal(generated.response.status, 201);
    assert.equal(generated.body.data.trip.tripId, httpTestTrip.tripId);

    const retrieved = await requestJson(baseUrl, `/api/trips/${httpTestTrip.tripId}`);
    assert.equal(retrieved.response.status, 200);
    assert.equal(retrieved.body.data.trip.version, 1);

    const completed = await requestJson(
      baseUrl,
      `/api/trips/${httpTestTrip.tripId}/activities/ACT-HTTP/complete`,
      {
        method: "POST",
        body: {
          expectedVersion: 1,
          actualCost: 150,
          completedDate: "2099-01-10",
          completedTime: "11:30",
        },
      }
    );
    assert.equal(completed.response.status, 200);

    const disruption = await requestJson(
      baseUrl,
      `/api/trips/${httpTestTrip.tripId}/disruptions`,
      { method: "POST", body: validDisruption }
    );
    assert.equal(disruption.response.status, 200);
    assert.equal(disruption.body.data.recoveryRequired, true);

    const retry = await requestJson(
      baseUrl,
      `/api/trips/${httpTestTrip.tripId}/recovery`,
      { method: "POST", body: { expectedVersion: 2 } }
    );
    assert.equal(retry.response.status, 200);

    const accepted = await requestJson(
      baseUrl,
      `/api/trips/${httpTestTrip.tripId}/recovery/REC-HTTP-001/accept`,
      { method: "POST", body: { expectedVersion: 2 } }
    );
    assert.equal(accepted.response.status, 200);

    const rejected = await requestJson(
      baseUrl,
      `/api/trips/${httpTestTrip.tripId}/recovery/REC-HTTP-001/reject`,
      { method: "POST", body: { expectedVersion: 2 } }
    );
    assert.equal(rejected.response.status, 200);

    const weather = await requestJson(
      baseUrl,
      "/api/weather?startDate=2099-01-10&numberOfDays=2"
    );
    assert.equal(weather.response.status, 200);
    assert.equal(weather.body.data.source, "open_meteo");

    const scenarios = await requestJson(baseUrl, "/api/evaluation/scenarios");
    assert.equal(scenarios.response.status, 200);
    assert.equal(scenarios.body.data.count, 1);

    const evaluation = await requestJson(baseUrl, "/api/evaluation/run", {
      method: "POST",
      body: { scenarioIds: ["SCN-HTTP-001"] },
    });
    assert.equal(evaluation.response.status, 200);
    assert.equal(evaluation.body.data.scenarioCount, 1);

    assert.equal(calls.length, 7);
    assert.deepEqual(calls[0], ["createTrip", validPreferences]);
    assert.deepEqual(calls[1], ["getTrip", httpTestTrip.tripId]);
    assert.equal(calls[2][1].expectedVersion, 1);
    assert.equal(calls[3][1].disruption.type, "weather");
    assert.deepEqual(calls[4], [
      "retryRecovery",
      { tripId: httpTestTrip.tripId, expectedVersion: 2 },
    ]);
    assert.equal(calls[5][1].proposalId, "REC-HTTP-001");
    assert.equal(calls[6][1].proposalId, "REC-HTTP-001");
  });
});

test("input validation, service errors, malformed JSON, and unknown routes are centralized", async () => {
  const tripService = createHttpTestTripService({
    getTrip: async () => {
      throw new VersionConflictServiceError(1, 2);
    },
  });
  const app = await createTestApp({ tripService });

  await withHttpServer(app, async (baseUrl) => {
    const root = await requestJson(baseUrl, "/");
    assert.equal(root.response.status, 200);
    assert.equal(root.body.project, "SmartTrip");

    const invalidPreferences = await requestJson(baseUrl, "/api/trips/generate", {
      method: "POST",
      body: { ...validPreferences, unexpected: true },
    });
    assert.equal(invalidPreferences.response.status, 400);
    assert.equal(invalidPreferences.body.error.code, "VALIDATION_ERROR");

    const invalidWeather = await requestJson(
      baseUrl,
      "/api/weather?startDate=not-a-date&numberOfDays=2"
    );
    assert.equal(invalidWeather.response.status, 400);

    const conflict = await requestJson(baseUrl, "/api/trips/TRIP-HTTP-001");
    assert.equal(conflict.response.status, 409);
    assert.equal(conflict.body.error.code, "VERSION_CONFLICT");
    assert.deepEqual(conflict.body.error.details, {
      expectedVersion: 1,
      currentVersion: 2,
    });

    const malformed = await fetch(`${baseUrl}/api/evaluation/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid-json",
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, "VALIDATION_ERROR");

    const unknownRoute = await requestJson(baseUrl, "/api/not-a-route");
    assert.equal(unknownRoute.response.status, 404);
    assert.equal(unknownRoute.body.success, false);
    assert.equal(unknownRoute.body.error.code, "INTERNAL_SERVER_ERROR");
  });
});

test("each state-changing endpoint validates its request before invoking the service", async () => {
  const app = await createTestApp();
  await withHttpServer(app, async (baseUrl) => {
    const invalidRequests = [
      ["/api/trips/generate", "POST", { ...validPreferences, startLocation: null }],
      ["/api/trips/TRIP/activities/ACT/complete", "POST", {
        expectedVersion: 1,
        actualCost: -1,
        completedDate: "2099-01-10",
        completedTime: "11:00",
      }],
      ["/api/trips/TRIP/disruptions", "POST", {
        ...validDisruption,
        expectedVersion: "1",
      }],
      ["/api/trips/TRIP/recovery", "POST", { expectedVersion: 0 }],
      ["/api/trips/TRIP/recovery/REC/accept", "POST", { expectedVersion: "2" }],
      ["/api/trips/TRIP/recovery/REC/reject", "POST", {}],
      ["/api/evaluation/run", "POST", { scenarioIds: "SCN-HTTP-001" }],
    ];

    for (const [path, method, body] of invalidRequests) {
      const result = await requestJson(baseUrl, path, { method, body });
      assert.equal(result.response.status, 400, `${method} ${path}`);
      assert.equal(result.body.success, false);
      assert.equal(result.body.error.code, "VALIDATION_ERROR");
    }

    const invalidFilter = await requestJson(
      baseUrl,
      "/api/attractions?category=unlisted"
    );
    assert.equal(invalidFilter.response.status, 400);
    const unknownWeatherFilter = await requestJson(
      baseUrl,
      "/api/weather?startDate=2099-01-10&numberOfDays=2&city=London"
    );
    assert.equal(unknownWeatherFilter.response.status, 400);
  });
});

test("evaluation rejects unknown scenario IDs without fabricating a result", async () => {
  const app = await createTestApp();
  await withHttpServer(app, async (baseUrl) => {
    const result = await requestJson(baseUrl, "/api/evaluation/run", {
      method: "POST",
      body: { scenarioIds: ["SCN-NOT-AVAILABLE"] },
    });
    assert.equal(result.response.status, 404);
    assert.equal(result.body.error.code, "SCENARIO_NOT_FOUND");
  });
});

test("unavailable production modules do not fabricate attraction, forecast, or evaluation data", async () => {
  const dependencies = await createProductionDependencies({ logger: silentLogger });
  const status = dependencies.getDependencyStatus();
  assert.equal(status.available, false);
  const missingNames = status.missing.map((item) => item.dependency);
  assert.ok(missingNames.includes("attraction dataset"));
  assert.ok(missingNames.includes("weather service"));
  assert.ok(missingNames.includes("travel service"));
  assert.ok(missingNames.includes("crowd service"));
  assert.ok(missingNames.includes("popularity baseline"));
  assert.ok(missingNames.includes("evaluation scenario dataset"));
  assert.ok(missingNames.includes("evaluation service"));

  const app = await createApp({ dependencies, logger: silentLogger });
  await withHttpServer(app, async (baseUrl) => {
    const health = await requestJson(baseUrl, "/api/health");
    assert.equal(health.response.status, 200);

    const attractions = await requestJson(baseUrl, "/api/attractions");
    assert.equal(attractions.response.status, 503);
    assert.equal(attractions.body.success, false);
    assert.equal(attractions.body.error.code, "INTERNAL_SERVER_ERROR");

    const weather = await requestJson(
      baseUrl,
      "/api/weather?startDate=2099-01-10&numberOfDays=2"
    );
    assert.equal(weather.response.status, 200);
    assert.equal(weather.body.data.source, "unavailable");
    assert.deepEqual(weather.body.data.forecast, []);
    assert.ok(weather.body.data.warnings.length > 0);

    const scenarios = await requestJson(baseUrl, "/api/evaluation/scenarios");
    assert.equal(scenarios.response.status, 503);
    assert.equal(scenarios.body.success, false);
  });
});

test("HTTP trip lifecycle uses the real generator and state service with labelled test providers", async () => {
  const { createTripService } = await import("../../services/tripService.js");
  const { InMemoryTripRepository, makeRecoveryResult, makeValidation } =
    await import("./testDoubles.js");
  let id = 0;
  const repository = new InMemoryTripRepository();
  const service = createTripService({
    repository,
    buildPlanningContext: async (trip) => createTestPlanningContext(trip),
    idGenerator: (prefix) => `${prefix}-REAL-ALGORITHM-HTTP-${++id}`,
    clock: () => new Date("2098-12-01T00:00:00Z"),
    validate: ({ context }) => {
      const hasPending = context.currentTrip?.recoveryProposals?.some(
        (proposal) => proposal.status === "pending"
      );
      return context.activeDisruptions.length > 0 && !hasPending
        ? makeValidation(false, [{
            code: "ATTRACTION_UNAVAILABLE",
            constraintType: "hard",
            message: "Labeled test disruption",
            activityIds: [],
            dayNumbers: [],
          }])
        : makeValidation(true);
    },
    recover: ({ trip }) => makeRecoveryResult(trip, true),
  });
  const app = await createTestApp({ tripService: service });

  await withHttpServer(app, async (baseUrl) => {
    const created = await requestJson(baseUrl, "/api/trips/generate", {
      method: "POST",
      body: validPreferences,
    });
    assert.equal(created.response.status, 201);
    const trip = created.body.data.trip;
    assert.equal(trip.version, 1);
    const firstActivity = trip.itinerary[0].activities[0];
    const completed = await requestJson(
      baseUrl,
      `/api/trips/${trip.tripId}/activities/${firstActivity.activityId}/complete`,
      {
        method: "POST",
        body: {
          expectedVersion: 1,
          actualCost: 125,
          completedDate: trip.itinerary[0].date,
          completedTime: firstActivity.endTime,
        },
      }
    );
    assert.equal(completed.response.status, 200);
    assert.equal(completed.body.data.trip.version, 2);

    const disruption = await requestJson(
      baseUrl,
      `/api/trips/${trip.tripId}/disruptions`,
      {
        method: "POST",
        body: {
          expectedVersion: 2,
          type: "attraction_unavailable",
          source: "user_reported",
          affectedActivityIds: [],
          affectedAttractionIds: ["HYD001"],
          date: null,
          startTime: null,
          endTime: null,
          details: {
            isAvailable: false,
            reason: "Labeled test disruption",
          },
        },
      }
    );
    assert.equal(disruption.response.status, 200);
    assert.equal(disruption.body.data.recoveryRequired, true);
    const proposalId = disruption.body.data.proposal.proposalId;

    const accepted = await requestJson(
      baseUrl,
      `/api/trips/${trip.tripId}/recovery/${proposalId}/accept`,
      { method: "POST", body: { expectedVersion: 3 } }
    );
    assert.equal(accepted.response.status, 200);
    assert.equal(accepted.body.data.trip.version, 4);
    assert.equal(
      accepted.body.data.trip.itinerary[0].activities[0].status,
      "completed"
    );
    assert.equal(accepted.body.data.trip.disruptions[0].status, "active");

    const nextDisruption = await requestJson(
      baseUrl,
      `/api/trips/${trip.tripId}/disruptions`,
      {
        method: "POST",
        body: {
          expectedVersion: 4,
          type: "unexpected_expense",
          source: "user_reported",
          affectedActivityIds: [],
          affectedAttractionIds: [],
          date: null,
          startTime: null,
          endTime: null,
          details: { amount: 25, reason: "Labeled test expense" },
        },
      }
    );
    assert.equal(nextDisruption.response.status, 200);
    assert.equal(nextDisruption.body.data.trip.version, 5);
    assert.equal(nextDisruption.body.data.trip.budget.actualSpent, 150);
    assert.equal(nextDisruption.body.data.trip.disruptions.length, 2);
  });
});

test("HTTP disruption flow integrates the production generator, validator, recovery engine, and budget utility", async () => {
  const { createTripService } = await import("../../services/tripService.js");
  const { InMemoryTripRepository } = await import("./testDoubles.js");
  let id = 0;
  const service = createTripService({
    repository: new InMemoryTripRepository(),
    buildPlanningContext: async (trip) => createTestPlanningContext(trip),
    idGenerator: (prefix) => `${prefix}-ALGORITHM-INTEGRATION-${++id}`,
    clock: () => new Date("2098-12-01T00:00:00Z"),
  });
  const app = await createTestApp({ tripService: service });

  await withHttpServer(app, async (baseUrl) => {
    const created = await requestJson(baseUrl, "/api/trips/generate", {
      method: "POST",
      body: validPreferences,
    });
    assert.equal(created.response.status, 201);

    const disruption = await requestJson(
      baseUrl,
      `/api/trips/${created.body.data.trip.tripId}/disruptions`,
      {
        method: "POST",
        body: {
          expectedVersion: 1,
          type: "unexpected_expense",
          source: "user_reported",
          affectedActivityIds: [],
          affectedAttractionIds: [],
          date: null,
          startTime: null,
          endTime: null,
          details: {
            amount: 20000,
            reason: "Labeled algorithm integration test expense",
          },
        },
      }
    );
    assert.equal(disruption.response.status, 200);
    assert.equal(disruption.body.data.trip.version, 2);
    assert.equal(disruption.body.data.trip.budget.actualSpent, 20000);
    assert.equal(disruption.body.data.recoveryRequired, true);
    assert.equal(disruption.body.data.proposal.isFeasible, false);
    assert.ok(
      disruption.body.data.proposal.validation.violations.some(
        (violation) => violation.code === "BUDGET_EXCEEDED"
      )
    );
  });
});
