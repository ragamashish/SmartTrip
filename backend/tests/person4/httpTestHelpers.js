import { createTestPlanningContext } from "./testDoubles.js";

export const HTTP_TEST_FIXTURE_LABEL =
  "Person 4 HTTP-only fixture; illustrative and not production data";

export const httpTestTrip = Object.freeze({
  tripId: "TRIP-HTTP-001",
  version: 1,
  status: "feasible",
  fixtureLabel: HTTP_TEST_FIXTURE_LABEL,
});

export function createHttpTestDependencies(overrides = {}) {
  const attractions = createTestPlanningContext().attractions;
  attractions[0].accessibility.wheelchairAccessible = null;
  attractions[1].accessibility.wheelchairAccessible = false;
  attractions[1].categories.push("heritage");
  const scenarios = [{
    scenarioId: "SCN-HTTP-001",
    name: HTTP_TEST_FIXTURE_LABEL,
    description: HTTP_TEST_FIXTURE_LABEL,
    preferences: {},
    events: [],
  }];
  return {
    listAttractions: async () => attractions,
    getWeatherForecast: async ({ startDate, numberOfDays }) => ({
      city: "Hyderabad",
      timezone: "Asia/Kolkata",
      source: "open_meteo",
      forecast: [{
        date: startDate,
        startTime: "09:00",
        endTime: "18:00",
        condition: "clear",
        temperatureCelsius: 25,
        precipitationProbability: 0,
        source: "open_meteo",
        fetchedAt: "2098-12-01T00:00:00Z",
        numberOfDays,
      }],
      warnings: [],
    }),
    listScenarios: async () => scenarios,
    runEvaluation: async (scenarioIds) => ({
      results: [],
      scenarioCount: scenarioIds.length || scenarios.length,
      algorithms: ["popularity_baseline", "proposed"],
    }),
    ...overrides,
  };
}

export function createHttpTestTripService(overrides = {}) {
  return {
    createTrip: async () => httpTestTrip,
    getTrip: async () => httpTestTrip,
    completeActivity: async () => httpTestTrip,
    applyDisruption: async () => ({
      trip: httpTestTrip,
      recoveryRequired: true,
      proposal: { proposalId: "REC-HTTP-001", isFeasible: true },
    }),
    retryRecovery: async () => ({
      trip: httpTestTrip,
      recoveryRequired: true,
      proposal: { proposalId: "REC-HTTP-001", isFeasible: true },
    }),
    acceptRecovery: async () => httpTestTrip,
    rejectRecovery: async () => httpTestTrip,
    ...overrides,
  };
}

export async function withHttpServer(app, run) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeIdleConnections?.();
    });
  }
}

export async function requestJson(baseUrl, path, { method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    response,
    body: await response.json(),
  };
}
