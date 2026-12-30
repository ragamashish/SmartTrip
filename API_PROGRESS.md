# Person 4 API Progress

## Database and Trip State

Implemented:

- Environment-based MongoDB configuration for database `smarttrip` and collection `trips`.
- Contracted Mongoose Trip model and public serialization.
- Conditional single-document updates for state, version checks, and history.
- Trip generation, retrieval, activity completion, disruption, retry, acceptance, and rejection service operations.
- Structured service errors and service-level input validation.

The test repository does not prove MongoDB atomicity. A separately gated live MongoDB test targets only `smarttrip_test` and is not run without explicit opt-in.

## REST API and Integration

Implemented all 12 contracted endpoints:

- `GET /api/health`
- `GET /api/attractions`
- `POST /api/trips/generate`
- `GET /api/trips/:tripId`
- `POST /api/trips/:tripId/activities/:activityId/complete`
- `POST /api/trips/:tripId/disruptions`
- `POST /api/trips/:tripId/recovery`
- `POST /api/trips/:tripId/recovery/:proposalId/accept`
- `POST /api/trips/:tripId/recovery/:proposalId/reject`
- `GET /api/weather`
- `GET /api/evaluation/scenarios`
- `POST /api/evaluation/run`

The root endpoint is preserved. `backend/app.js` separates Express initialization from network startup. CORS uses `FRONTEND_URL`; JSON bodies are limited to 256 KB; startup keeps health available when MongoDB is unavailable; SIGINT/SIGTERM initiate graceful shutdown.

The existing generator, validator, recovery engine, budget utility, and preservation/change utilities are used through the trip service and algorithm modules. Missing external modules are not replaced with production fixtures.

## Verification

- `npm ci`: succeeded from the committed dependency lockfile.
- `npm --prefix backend test`: 128 tests; 127 passed, 0 failed, 1 live MongoDB integration test skipped because its explicit test-database opt-in and URI were not configured.
- The 91 original algorithm tests remain passing. Database-independent model/service tests and seven HTTP contract tests also pass.
- The HTTP algorithm integration test exercises generation, validation, budget accounting, and unsuccessful recovery using labelled test providers. No actual Person 3 provider integration or MongoDB persistence test ran.
- Full and production-only `npm audit` currently report zero vulnerabilities.

## Production Integration Dependencies

These Person 3 files/exports were absent in the inspected workspace:

- `backend/data/attractions.json` (array of contracted Attraction objects)
- `backend/services/weatherService.js` (`getWeatherForecast`)
- `backend/services/travelService.js` (`getTravelEstimate`, `buildTravelMatrix`)
- `backend/services/crowdService.js` (`getCrowdEstimates`)
- `backend/algorithms/baseline.js` (`generateBaselineItinerary`, `recoverBaselineItinerary`)
- `backend/data/scenarios.json` (array of EvaluationScenario objects)
- `backend/services/evaluationService.js` (`runEvaluation`)

`backend/config/dependencies.js` loads those exact integration points when present. Weather responds with an explicit unavailable source and warning when its provider is absent. Attraction, planning, and evaluation calls remain unavailable rather than returning fabricated data/results. The health endpoint reports Express availability only.

## Deployment

Configure these environment variables in Render; never commit their values:

- `PORT` (provided by Render)
- `FRONTEND_URL` (deployed frontend origin)
- `MONGODB_URI` (authorized MongoDB connection string)

Set the Render service root to `backend`, build command to `npm ci`, and start command to `npm start`. The manifest declares Node `>=20.19.0`, matching the installed Mongoose requirement. Verify `GET /api/health`, then verify database-backed trip operations and each external-data route after their dependencies are configured. Health success alone does not establish database connectivity.

Optional live-test configuration must point to a dedicated test cluster/database and requires all of:

- `ALLOW_MONGODB_INTEGRATION_TESTS=true`
- `MONGODB_TEST_URI`
- `MONGODB_TEST_DATABASE_NAME=smarttrip_test`

The gated test deletes only its uniquely generated test trip document; it never drops a database or collection.

## Remaining Contract/Integration Limitations

- The API error-code list has `DATABASE_UNAVAILABLE` and `WEATHER_SERVICE_UNAVAILABLE`, but no general service-unavailable or unknown-route code. For other unavailable dependencies and unknown routes, the error middleware uses the existing `INTERNAL_SERVER_ERROR` code with the required 503 or 404 status rather than publishing an uncontracted code. The shared contract should define generic codes/status pairs before final frontend integration.
- Retry revalidates first and creates no proposal when recovery is unnecessary. If the trip is infeasible but has no recorded disruption to use as an algorithm trigger, it returns `409 INVALID_TRIP_STATE` rather than inventing a disruption ID. A pending proposal superseded by a no-op feasible retry has no matching history event in the current schema; that edge remains for contract coordination.
- The contract has no expense idempotency key. Expected-version checks prevent duplicate submissions against the same version but cannot identify a semantically repeated expense submitted against a newer version.
- No live MongoDB credentials/database or Person 3 modules were available for production integration verification.
