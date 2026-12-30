# SmartTrip – Internal Module Contract

## 1. Document Information

Project: SmartTrip

Team: TEAM PASS

Version: 1.0

Status: Proposed for team agreement

Purpose: Define consistent internal JavaScript interfaces
between the core algorithms, external data services,
evaluation engine and application backend.

## 2. General Development Rules

- Use JavaScript ES modules.
- Use named exports for shared functions.
- Follow DATA_SCHEMA.md for all data structures.
- Follow API_CONTRACT.md for public REST APIs.
- Do not change shared interfaces without team coordination.
- Do not mutate input objects inside algorithm functions.
- Core algorithms must not depend on Express or MongoDB.
- Core algorithms must not directly call external APIs.
- Use deterministic inputs for algorithm testing.
- Never fabricate successful results.
- Never silently relax mandatory constraints.
- All costs are expressed in INR.
- All durations are expressed in minutes.
- All distances are expressed in kilometers.
- Trip dates use YYYY-MM-DD.
- Local activity times use HH:mm.
- Trip timezone is Asia/Kolkata.

## 3. Module Ownership

### Person 1 – Ashish

- algorithms/validator.js
- algorithms/scoring.js
- algorithms/generator.js
- algorithms/recovery.js
- utils/
- Core algorithm tests

### Person 2 – Frontend Developer

- frontend/
- Frontend API integration
- Frontend tests

### Person 3 – Data and Evaluation Developer

- data/attractions.json
- data/scenarios.json
- services/weatherService.js
- services/travelService.js
- services/crowdService.js
- services/evaluationService.js
- algorithms/baseline.js
- Data and evaluation tests

### Person 4 – Backend API Developer

- config/
- models/
- controllers/
- routes/
- middleware/
- services/tripService.js
- server.js
- Backend dependency configuration
- API and database tests

All paths above are relative to backend/, except frontend/.

## 4. Shared Planning Context

All core planning algorithms receive a common context.

PlanningContext:

{
  attractions: [],
  weatherForecast: [],
  crowdEstimates: [],
  travelMatrix: {},
  activeDisruptions: [],
  currentTrip: null,
  searchLimits: {}
}

Definitions:

attractions:
Attraction objects following DATA_SCHEMA.md.

weatherForecast:
Weather records following DATA_SCHEMA.md.

crowdEstimates:
Crowd records following DATA_SCHEMA.md.

travelMatrix:
Precomputed travel estimates between relevant locations.

activeDisruptions:
Applicable disruption records.

currentTrip:
Latest committed trip state during recovery.
Null during initial generation.

searchLimits:
Optional bounded-search configuration.

The application backend prepares this context using
Person 3's services before calling the algorithms.

Algorithms must not fetch live external data independently.

## 5. Attraction Dataset

Owner: Person 3

File:

backend/data/attractions.json

Expected structure:

[
  {
    "attractionId": "HYD001",
    "name": "Example Attraction",
    "city": "Hyderabad"
  }
]

The above object is abbreviated.

Every actual attraction must contain the complete
Attraction structure defined in DATA_SCHEMA.md.

Requirements:

- Unique attraction IDs.
- Valid geographic coordinates.
- Valid opening hours.
- Non-negative estimated costs.
- Valid visit durations.
- Explicit accessibility information.
- Unknown accessibility represented by null.
- Crowd information identified as simulated.
- Data sources recorded.

## 6. Weather Service

Owner: Person 3

File:

backend/services/weatherService.js

Function:

async function getWeatherForecast({
  startDate,
  numberOfDays,
  location
})

Returns:

{
  city: "Hyderabad",
  timezone: "Asia/Kolkata",
  source: "open_meteo",
  forecast: [],
  warnings: []
}

The forecast array must follow DATA_SCHEMA.md.

Requirements:

- Use Open-Meteo.
- Use the requested dates.
- Map weather codes to agreed weather conditions.
- Handle unavailable forecast dates.
- Return explicit warnings for unavailable data.
- Do not silently substitute simulated forecasts.

When unavailable, return the appropriate unavailable
source and empty or partial forecast data.

## 7. Travel Service

Owner: Person 3

File:

backend/services/travelService.js

Function:

async function getTravelEstimate({
  from,
  to
})

Location format:

{
  latitude: 17.0,
  longitude: 78.0
}

Returns:

{
  durationMinutes: 20,
  distanceKm: 5.2,
  estimatedCost: 50,
  source: "osrm"
}

The values above are illustrative.

Supported sources:

- osrm
- estimated

Requirements:

- Use OSRM when available.
- Provide a documented estimation fallback.
- Label fallback results as estimated.
- Return non-negative travel values.
- Handle identical locations correctly.
- Document the travel-cost estimation formula.

Additional function:

async function buildTravelMatrix({
  locations
})

Each location contains:

{
  locationId: "HYD001",
  latitude: 17.0,
  longitude: 78.0
}

Returns a directed travel matrix:

{
  "START": {
    "HYD001": {
      durationMinutes: 20,
      distanceKm: 5.2,
      estimatedCost: 50,
      source: "estimated"
    }
  }
}

START identifies the trip starting location.

Attraction locations use attractionId.

Other required locations must have consistent unique IDs.

Travel estimates must include all relevant location pairs.

Do not assume travel estimates are symmetric.

## 8. Crowd Service

Owner: Person 3

File:

backend/services/crowdService.js

Function:

function getCrowdEstimates({
  attractions,
  startDate,
  numberOfDays,
  activeDisruptions
})

Returns:

[
  {
    attractionId: "HYD001",
    date: "2027-01-01",
    startTime: "10:00",
    endTime: "12:00",
    crowdLevel: "medium",
    source: "simulated"
  }
]

Supported crowd levels:

- low
- medium
- high

Requirements:

- Use deterministic simulation.
- Consider base crowd levels, day and time.
- Apply relevant crowd disruption conditions.
- Identical inputs must produce identical outputs.
- Never claim live crowd tracking.

## 9. Shared Budget Utility

Owner: Person 1

File:

backend/utils/budgetUtils.js

Function:

function calculateBudget({
  totalBudget,
  actualSpent,
  itinerary
})

Returns:

{
  totalBudget,
  actualSpent,
  remainingBudget,
  estimatedRemainingCost,
  projectedTotalCost,
  budgetBuffer
}

Formulas:

remainingBudget =
  totalBudget - actualSpent

estimatedRemainingCost =
  estimated activity and inbound travel costs
  of applicable upcoming and disrupted activities

projectedTotalCost =
  actualSpent + estimatedRemainingCost

budgetBuffer =
  totalBudget - projectedTotalCost

Requirements:

- Exclude completed activity estimates.
- Exclude cancelled activity estimates.
- Preserve actual expenditure.
- Do not hide negative budget values.
- Do not modify the itinerary.

Person 4 records actual expenses exactly once.

The budget utility calculates budget values but does not
record expenses or modify persistent trip state.

## 10. Constraint Validator

Owner: Person 1

File:

backend/algorithms/validator.js

Function:

function validateItinerary({
  itinerary,
  preferences,
  context,
  actualSpent = 0
})

Returns:

{
  isFeasible: true,
  applicableHardConstraints: 0,
  satisfiedHardConstraints: 0,
  hardViolationCount: 0,
  constraintSatisfactionRate: null,
  violations: [],
  warnings: []
}

The above values illustrate the response structure.

Requirements:

- Validate the complete remaining itinerary.
- Validate budget.
- Validate accessibility.
- Validate attraction availability.
- Validate opening hours.
- Validate daily time limits.
- Validate activity overlap.
- Validate travel time.
- Validate fixed commitments.
- Validate completed activity preservation.
- Validate mandatory weather requirements.
- Validate mandatory crowd requirements.
- Validate duplicate attractions.

Use context.currentTrip as the reference state when
checking preservation during recovery.

Completed activities are historical records.

Do not invalidate a completed visit merely because
weather or availability changes afterward.

Hard constraint failures must produce explicit violations.

Soft constraint concerns may produce warnings.

Use the violation structure defined in DATA_SCHEMA.md.

Constraint satisfaction rate:

satisfiedHardConstraints /
applicableHardConstraints * 100

Return null when no hard constraint checks are applicable.

The counting policy must be documented and applied
consistently to both proposed and baseline algorithms.

isFeasible must be false when hard violations exist.

## 11. Scoring Engine

Owner: Person 1

File:

backend/algorithms/scoring.js

Function:

function scoreAttraction({
  attraction,
  preferences,
  date,
  startTime,
  context,
  previousLocationId
})

Returns:

{
  totalScore: 0,
  breakdown: {
    interestScore: 0,
    weatherScore: 0,
    crowdScore: 0,
    travelScore: 0,
    budgetScore: 0
  }
}

Additional function:

function scoreItinerary({
  itinerary,
  preferences,
  context,
  mode
})

Supported modes:

- generation
- recovery

Returns:

{
  totalScore: 0,
  breakdown: {}
}

Requirements:

- Use documented scoring weights.
- Normalize scoring components consistently.
- Use deterministic tie-breaking.
- Consider activity preservation during recovery.
- Do not treat a high score as proof of feasibility.
- Validate hard constraints separately.

Exact scoring weights will be finalized during
algorithm implementation.

## 12. Itinerary Generation Engine

Owner: Person 1

File:

backend/algorithms/generator.js

Function:

function generateItinerary({
  preferences,
  context
})

Returns:

{
  isFeasible: true,
  itinerary: [],
  budget: null,
  validation: null,
  searchLimitReached: false,
  explanation: ""
}

For successful generation:

- isFeasible must be true.
- itinerary contains valid Day objects.
- budget contains the calculated Budget object.
- validation contains the actual Validation result.

For unsuccessful generation:

- isFeasible must be false.
- itinerary must be empty.
- budget may be null.
- validation contains available conflict information.
- explanation describes the failure.
- searchLimitReached identifies bounded-search exhaustion.

Requirements:

- Support two-day and three-day trips.
- Respect traveler preferences.
- Respect all mandatory constraints.
- Include fixed commitments.
- Use constraint filtering.
- Use weighted scoring.
- Use bounded search.
- Validate the final itinerary.
- Return explicit failure when necessary.

The generator must not save data in MongoDB.

Person 4 persists the generated trip.

## 13. Hierarchical Recovery Engine

Owner: Person 1

File:

backend/algorithms/recovery.js

Function:

function recoverItinerary({
  trip,
  disruption,
  context
})

trip:
Latest committed Trip object after the disruption
and any immediate expenditure have been recorded.

disruption:
The triggering Disruption object.

context:
PlanningContext containing the latest trip state
and all applicable disruption conditions.

Returns:

{
  recoveryLevel: "local",
  isFeasible: true,
  proposedItinerary: [],
  proposedBudget: null,
  validation: null,
  changes: [],
  preservationRate: null,
  replanningTimeMs: 0,
  attemptedLevels: [],
  searchLimitReached: false,
  explanation: ""
}

Supported recovery levels:

- local
- same_day
- cross_day
- none

Recovery sequence:

1. Attempt local repair.
2. Validate the complete remaining itinerary.
3. Return a feasible local candidate if found.
4. Otherwise attempt same-day repair.
5. Validate the complete remaining itinerary.
6. Return a feasible same-day candidate if found.
7. Otherwise attempt cross-day repair.
8. Validate the complete remaining itinerary.
9. Return a feasible cross-day candidate if found.
10. Otherwise return explicit unsuccessful recovery.

Requirements:

- Preserve completed activities.
- Preserve fixed commitments.
- Preserve actual expenditure.
- Use the latest committed itinerary.
- Apply all relevant active disruptions.
- Minimize unnecessary modifications.
- Use bounded search.
- Do not silently relax mandatory constraints.
- Do not mutate the committed trip.
- Do not persist proposals.
- Do not accept or reject proposals.

Person 4 creates proposal IDs, baseVersion,
status and timestamps before persistence.

For unsuccessful recovery:

recoveryLevel = "none"

isFeasible = false

proposedItinerary = []

proposedBudget = null

Return available validation conflicts and explanation.

If no feasible candidate is found within the search
limits, do not claim that no mathematical solution exists.

## 14. Preservation Utility

Owner: Person 1

File:

backend/utils/preservationUtils.js

Function:

function calculatePreservation({
  originalItinerary,
  proposedItinerary,
  affectedActivityIds
})

Returns:

{
  unaffectedActivityCount: 0,
  preservedActivityCount: 0,
  preservationRate: null
}

Preservation rate:

preserved unaffected remaining activities /
original unaffected remaining activities * 100

An unaffected activity is preserved when its identity,
scheduled day and scheduled time remain unchanged.

Completed activities and fixed commitments are checked
separately as mandatory preservation constraints.

Return null when there are no applicable unaffected
remaining activities.

Additional function:

function identifyChanges({
  originalItinerary,
  proposedItinerary
})

Returns an array of Change objects defined in
DATA_SCHEMA.md.

Moved activities retain their activity IDs.

Replacement activities receive new activity IDs.

## 15. Popularity Baseline

Owner: Person 3

File:

backend/algorithms/baseline.js

Function:

function generateBaselineItinerary({
  preferences,
  context
})

Returns the same generation result structure as
generateItinerary().

Additional function:

function recoverBaselineItinerary({
  trip,
  disruption,
  context
})

Returns the shared recovery result structure.

Baseline requirements:

- Rank attractions primarily by popularity.
- Use equivalent traveler preferences.
- Use equivalent attraction data.
- Use equivalent external conditions.
- Use the shared mandatory constraint validator.
- Preserve completed activities.
- Preserve fixed commitments.
- Preserve actual expenditure.
- Regenerate eligible remaining activities without
  hierarchical local-first preservation optimization.
- Return explicit unsuccessful results when necessary.

The baseline is not required to use the proposed
hierarchical recovery levels.

Use the agreed evaluation mapping for baseline
recovery results without mislabeling them as
hierarchical repairs.

## 16. Evaluation Service

Owner: Person 3

File:

backend/services/evaluationService.js

Function:

async function runEvaluation({
  scenarioIds,
  scenarios,
  contextProvider,
  proposedAlgorithms,
  baselineAlgorithms
})

Returns:

{
  results: [],
  scenarioCount: 0,
  algorithms: [
    "popularity_baseline",
    "proposed"
  ]
}

contextProvider supplies deterministic scenario inputs.

proposedAlgorithms contains:

- generateItinerary
- recoverItinerary

baselineAlgorithms contains:

- generateBaselineItinerary
- recoverBaselineItinerary

Every result must follow EvaluationResult in
DATA_SCHEMA.md.

Required metrics:

- Constraint satisfaction rate.
- Hard violation count.
- Preservation rate.
- Recovery success rate.
- Replanning execution time.
- Activity coverage rate.

Requirements:

- Use identical initial preferences and scenario events.
- Maintain independent state for each algorithm.
- Apply actual expenses exactly once.
- Use reproducible weather, crowd and travel inputs.
- Preserve failed outcomes.
- Measure actual algorithm execution time.
- Exclude external API latency from replanning time.
- Do not modify persistent user trips.
- Do not fabricate evaluation metrics.

## 17. Application Trip-State Service

Owner: Person 4

File:

backend/services/tripService.js

Proposed service functions:

async function createTrip(preferences)

async function getTrip(tripId)

async function completeActivity({
  tripId,
  activityId,
  expectedVersion,
  actualCost,
  completedDate,
  completedTime
})

async function applyDisruption({
  tripId,
  expectedVersion,
  disruption
})

async function retryRecovery({
  tripId,
  expectedVersion
})

async function acceptRecovery({
  tripId,
  proposalId,
  expectedVersion
})

async function rejectRecovery({
  tripId,
  proposalId,
  expectedVersion
})

Service outputs must support the response structures
defined in API_CONTRACT.md.

Responsibilities:

- Prepare planning context.
- Call generation and recovery algorithms.
- Call the shared validator.
- Call the shared budget utility.
- Maintain persistent trip state.
- Record actual expenditure.
- Maintain itinerary versions.
- Record disruptions.
- Persist recovery proposals.
- Manage recovery decisions.
- Maintain history.
- Prevent stale state updates.
- Handle database failures.

## 18. Version and State Rules

Initial trip version: 1

Increment the version when:

- An activity is completed.
- A disruption is applied.
- An actual expense is recorded independently.
- A recovery proposal is accepted.

An unexpected expense recorded as part of a disruption
must not cause two separate version increments.

Do not increment the version merely when:

- A trip is retrieved.
- A recovery proposal is generated.
- A recovery proposal is rejected.
- Evaluation is executed.

Use atomic conditional database updates.

Check both version and relevant proposal status.

Maintain at most one pending recovery proposal.

Supersede stale proposals after state-changing actions.

Do not commit a proposed itinerary before acceptance.

Revalidate proposals before acceptance.

## 19. Error Handling Rules

Invalid function inputs:

Throw an explicit input validation error.

Normal algorithm infeasibility:

Return a structured unsuccessful result.

Unavailable external data:

Return explicit unavailable information and warnings
where permitted by the shared contract.

Unexpected implementation errors:

Throw an error for the application backend to handle.

Database errors:

Handled by Person 4.

Public HTTP responses:

Follow API_CONTRACT.md.

Never return fabricated success.

## 20. Testing Rules

Every developer must test their assigned modules.

Core algorithm tests:

- Use deterministic fixtures.
- Do not require live external APIs.
- Do not require MongoDB.

External service tests:

- Test successful responses.
- Test unavailable responses.
- Test deterministic fallback behavior.

Application backend tests:

- Test database persistence.
- Test version conflicts.
- Test duplicate expense prevention.
- Test recovery proposal lifecycle.
- Test sequential disruptions.

Evaluation tests:

- Use reproducible scenarios.
- Verify metric calculations.
- Preserve unsuccessful outcomes.

Frontend tests:

- Follow shared mock responses.
- Verify actual API integration separately.

## 21. Integration Workflow

1. Agree on shared function interfaces.
2. Develop independent modules.
3. Test modules using isolated fixtures.
4. Communicate completed interfaces.
5. Integrate data services with algorithms.
6. Integrate algorithms with trip-state services.
7. Expose completed functionality through REST APIs.
8. Integrate the frontend.
9. Execute complete sequential disruption tests.
10. Execute baseline comparison.
11. Coordinate final deployment.

## 22. Contract Change Policy

No developer should independently change:

- Shared function names.
- Required function parameters.
- Required output fields.
- Data schema fields.
- Public REST endpoints.
- Shared status values.

If a change becomes necessary:

1. Inform Ashish.
2. Discuss the impact with affected developers.
3. Agree on the revised interface.
4. Update the shared documentation.
5. Update dependent implementations.
6. Test compatibility.

## 23. Final Agreement

This document defines the proposed internal integration
interfaces for SmartTrip.

DATA_SCHEMA.md remains authoritative for data structures.

API_CONTRACT.md remains authoritative for public APIs.

Any unresolved interface details must be agreed upon
before dependent modules are integrated.

All developers must follow the same finalized version
of this document.