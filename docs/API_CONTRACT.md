
# SmartTrip - REST API Contract

## Project Information

Project: SmartTrip
Title: Adaptive Multi-Day Itinerary Optimization with
       Sequential Disruption Recovery
Team: TEAM PASS
API Version: 1.0.0
Data Schema Version: 1.0.0

## 1. Purpose

This document defines the communication contract between
the SmartTrip frontend and backend.

All entities and field names must follow DATA_SCHEMA.md.

The frontend must not independently implement itinerary
optimization, constraint validation, budget calculations
or disruption recovery algorithms.

## 2. Base URL

Development:

http://localhost:5000

Production:

The deployed backend URL will be configured after
deployment.

Frontend environment variable:

VITE_API_BASE_URL=http://localhost:5000

All functional API endpoints use the /api prefix.

## 3. General API Conventions

- REST architecture.
- JSON request and response bodies.
- Content-Type: application/json.
- All monetary values use INR.
- Dates use YYYY-MM-DD.
- Activity times use HH:mm.
- Trip timezone is Asia/Kolkata.
- Public identifiers are strings.
- Unknown optional values use null.
- No authentication is required for the MVP.
- The backend is the source of truth for trip state.
- All state-changing requests for existing trips must
  include expectedVersion.
- Frontend must refresh trip state after a version conflict.

## 4. Standard Response Format

Successful response:

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

Error response:

```json
{
  "success": false,
  "message": "Request could not be processed",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": []
  }
}
```

The existing health and root endpoints are exceptions
to the standard response envelope.

A successful HTTP operation does not necessarily mean
that an itinerary or recovery proposal is feasible.

Feasibility is represented separately by validation
results and trip or proposal status.

## 5. HTTP Status Codes

200 OK:
Successful retrieval or state update.

201 Created:
A new trip has been generated and stored.

400 Bad Request:
Missing fields, invalid types or unsupported values.

404 Not Found:
Requested trip, activity, attraction, scenario or
recovery proposal does not exist.

409 Conflict:
Stale version, invalid state transition, duplicate
operation or superseded recovery proposal.

422 Unprocessable Entity:
Valid generation request but no feasible initial
itinerary could be produced within search limits.

500 Internal Server Error:
Unexpected backend failure.

503 Service Unavailable:
A required service is temporarily unavailable.

A failed recovery search returns HTTP 200 with
isFeasible false because the disruption has still
been successfully recorded.

## 6. Standard Error Codes

- VALIDATION_ERROR
- TRIP_NOT_FOUND
- ACTIVITY_NOT_FOUND
- ATTRACTION_NOT_FOUND
- PROPOSAL_NOT_FOUND
- SCENARIO_NOT_FOUND
- VERSION_CONFLICT
- INVALID_ACTIVITY_STATUS
- INVALID_TRIP_STATE
- INVALID_PROGRESS
- INVALID_PROPOSAL_STATUS
- NO_FEASIBLE_ITINERARY
- DUPLICATE_OPERATION
- WEATHER_SERVICE_UNAVAILABLE
- DATABASE_UNAVAILABLE
- INTERNAL_SERVER_ERROR

## 7. Health Check API

Method: GET
Endpoint: /api/health

Purpose:

Verify that the backend server is responding.

Response: 200 OK

```json
{
  "success": true,
  "status": "healthy",
  "service": "SmartTrip API"
}
```

This endpoint initially checks Express availability,
not database or external API connectivity.

## 8. Attraction Dataset API

Method: GET
Endpoint: /api/attractions

Purpose:

Retrieve the curated Hyderabad attraction dataset.

Optional query parameters:

- category: supported attraction category
- environment: indoor, outdoor or mixed
- wheelchairAccessible: true or false

Example:

GET /api/attractions?category=heritage

Response: 200 OK

```json
{
  "success": true,
  "message": "Attractions retrieved",
  "data": {
    "attractions": [],
    "count": 0
  }
}
```

Each attraction follows the Attraction schema.

The count represents the number of returned attractions.

Filtering must not represent unverified accessibility
as confirmed accessibility.

## 9. Generate Itinerary API

Method: POST
Endpoint: /api/trips/generate

Purpose:

Generate a personalized, constraint-aware multi-day
itinerary and store the initial trip state.

Request body:

```json
{
  "city": "Hyderabad",
  "startDate": "2027-01-10",
  "numberOfDays": 3,
  "totalBudget": 5000,
  "interests": ["heritage", "nature", "museum"],
  "dailyStartTime": "09:00",
  "dailyEndTime": "18:00",
  "startLocation": {
    "latitude": 17.385,
    "longitude": 78.4867
  },
  "accessibilityRequirements": {
    "wheelchairAccessible": false,
    "lowWalkingRequired": false
  },
  "crowdTolerance": "medium",
  "crowdConstraintMandatory": false,
  "weatherConstraintMandatory": true,
  "fixedCommitments": []
}
```

The request follows the TravelerPreferences schema.

Backend responsibilities:

1. Validate traveler preferences.
2. Load the attraction dataset.
3. Obtain available weather information.
4. Generate simulated crowd estimates.
5. Filter incompatible attractions.
6. Calculate attraction preference scores.
7. Schedule activities across trip days.
8. Include travel time and estimated travel cost.
9. Validate the complete itinerary.
10. Store a feasible trip with version 1.

Response: 201 Created

```json
{
  "success": true,
  "message": "Itinerary generated successfully",
  "data": {
    "trip": {}
  }
}
```

trip contains the complete Trip schema.

If no feasible itinerary is found:

Response: 422 Unprocessable Entity

```json
{
  "success": false,
  "message": "No feasible itinerary found",
  "error": {
    "code": "NO_FEASIBLE_ITINERARY",
    "details": {
      "validation": {},
      "searchLimitReached": false
    }
  }
}
```

The backend must not store an invalid initial itinerary
as a feasible trip.

Missing mandatory weather information must be reported
as a validation conflict rather than silently ignored.

## 10. Retrieve Trip API

Method: GET
Endpoint: /api/trips/:tripId

Example:

GET /api/trips/TRIP001

Purpose:

Retrieve the latest committed trip state, including
pending recovery proposals and disruption history.

Response: 200 OK

```json
{
  "success": true,
  "message": "Trip retrieved successfully",
  "data": {
    "trip": {}
  }
}
```

trip contains the complete Trip schema.

If the trip does not exist, return 404 TRIP_NOT_FOUND.

The frontend should use this endpoint after page refresh
or a version conflict.

## 11. Complete Activity API

Method: POST
Endpoint:
/api/trips/:tripId/activities/:activityId/complete

Purpose:

Mark an activity as completed, record its actual cost
and update the trip progress.

Request body:

```json
{
  "expectedVersion": 1,
  "actualCost": 150,
  "completedDate": "2027-01-10",
  "completedTime": "11:30"
}
```

actualCost includes the completed activity and its
inbound travel expense.

Backend responsibilities:

- Verify the trip version.
- Verify that the activity is eligible for completion.
- Prevent duplicate completion.
- Enforce chronological trip progress.
- Mark the activity as completed.
- Record actualCost.
- Update current date, time and location.
- Recalculate remaining budget.
- Revalidate the remaining itinerary.
- Supersede outdated pending recovery proposals.
- Increment trip version.
- Append an activity_completed history event.

Response: 200 OK

```json
{
  "success": true,
  "message": "Activity completed successfully",
  "data": {
    "trip": {}
  }
}
```

If actual spending makes the remaining itinerary
infeasible, the updated trip must reflect that conflict.

The frontend can then invoke the recovery endpoint.

## 12. Apply Disruption API

Method: POST
Endpoint: /api/trips/:tripId/disruptions

Purpose:

Record a new disruption and attempt hierarchical
recovery using the latest trip state.

Common request fields:

- expectedVersion
- type
- source
- affectedActivityIds
- affectedAttractionIds
- date
- startTime
- endTime
- details

### 12.1 Weather Disruption

```json
{
  "expectedVersion": 1,
  "type": "weather",
  "source": "simulated",
  "affectedActivityIds": [],
  "affectedAttractionIds": [],
  "date": "2027-01-11",
  "startTime": "10:00",
  "endTime": "15:00",
  "details": {
    "weatherCondition": "heavy_rain"
  }
}
```

### 12.2 Crowd Disruption

```json
{
  "expectedVersion": 1,
  "type": "crowd",
  "source": "simulated",
  "affectedActivityIds": [],
  "affectedAttractionIds": ["HYD001"],
  "date": "2027-01-11",
  "startTime": "10:00",
  "endTime": "14:00",
  "details": {
    "crowdLevel": "high"
  }
}
```

### 12.3 Unexpected Expense

```json
{
  "expectedVersion": 1,
  "type": "unexpected_expense",
  "source": "user_reported",
  "affectedActivityIds": [],
  "affectedAttractionIds": [],
  "date": null,
  "startTime": null,
  "endTime": null,
  "details": {
    "amount": 700,
    "reason": "Unexpected transportation expense"
  }
}
```

### 12.4 Attraction Unavailable

```json
{
  "expectedVersion": 1,
  "type": "attraction_unavailable",
  "source": "user_reported",
  "affectedActivityIds": [],
  "affectedAttractionIds": ["HYD001"],
  "date": "2027-01-11",
  "startTime": null,
  "endTime": null,
  "details": {
    "isAvailable": false,
    "reason": "Temporary closure"
  }
}
```

A date with null startTime and endTime means the
disruption applies throughout that date.

### 12.5 Accessibility Disruption

```json
{
  "expectedVersion": 1,
  "type": "accessibility",
  "source": "user_reported",
  "affectedActivityIds": [],
  "affectedAttractionIds": ["HYD001"],
  "date": null,
  "startTime": null,
  "endTime": null,
  "details": {
    "wheelchairAccessible": false,
    "lowWalkingRequired": null,
    "reason": "Accessibility facility unavailable"
  }
}
```

Backend execution sequence:

1. Validate the request and expectedVersion.
2. Load the latest trip state.
3. Supersede any older pending recovery proposal.
4. Create and record the disruption.
5. Apply unexpected expenses exactly once.
6. Increment the trip version.
7. Identify affected remaining activities.
8. Revalidate the remaining itinerary.
9. Determine whether recovery is necessary.
10. Attempt local repair when necessary.
11. Escalate to same-day repair if local repair fails.
12. Escalate to cross-day repair if same-day repair fails.
13. Validate the complete remaining itinerary for
    every candidate.
14. Store the resulting proposal or failure outcome.
15. Return the latest committed trip and proposal.

A soft-preference disruption may trigger recovery even
when the existing itinerary remains hard-feasible.

If no activity is affected and no improvement is
necessary, return recoveryRequired false.

### Successful Recovery Proposal

Response: 200 OK

```json
{
  "success": true,
  "message": "Disruption recorded and recovery proposed",
  "data": {
    "trip": {},
    "recoveryRequired": true,
    "proposal": {}
  }
}
```

proposal follows the complete RecoveryProposal schema.

The proposed itinerary is not committed until accepted.

### No Feasible Recovery

Response: 200 OK

```json
{
  "success": true,
  "message": "Disruption recorded but recovery failed",
  "data": {
    "trip": {},
    "recoveryRequired": true,
    "proposal": {
      "recoveryLevel": "none",
      "status": "no_feasible_recovery",
      "isFeasible": false,
      "proposedItinerary": [],
      "proposedBudget": null,
      "validation": {},
      "attemptedLevels": [
        "local",
        "same_day",
        "cross_day"
      ],
      "searchLimitReached": false
    }
  }
}
```

The proposal shown above is abbreviated. Actual responses
must include all required RecoveryProposal fields.

The committed itinerary must not be marked feasible
if hard violations remain.

### Recovery Not Required

Response: 200 OK

```json
{
  "success": true,
  "message": "Disruption recorded; recovery not required",
  "data": {
    "trip": {},
    "recoveryRequired": false,
    "proposal": null
  }
}
```

## 13. Retry Recovery API

Method: POST
Endpoint: /api/trips/:tripId/recovery

Purpose:

Attempt recovery for the current trip state without
recording a new disruption or expense.

Request body:

```json
{
  "expectedVersion": 2
}
```

Backend responsibilities:

- Verify the current trip version.
- Load the latest committed itinerary.
- Consider all applicable active disruptions.
- Supersede any older pending proposal.
- Execute hierarchical recovery when necessary.
- Return the latest trip and recovery outcome.

Response: 200 OK

```json
{
  "success": true,
  "message": "Recovery attempt completed",
  "data": {
    "trip": {},
    "recoveryRequired": true,
    "proposal": {}
  }
}
```

The same recovery outcome formats defined in section 12
apply to this endpoint.

Recovery proposal creation does not increment the
committed itinerary version.

## 14. Accept Recovery API

Method: POST
Endpoint:
/api/trips/:tripId/recovery/:proposalId/accept

Purpose:

Commit a feasible recovery proposal.

Request body:

```json
{
  "expectedVersion": 2
}
```

Backend responsibilities:

1. Verify the current trip version.
2. Locate the requested recovery proposal.
3. Ensure the proposal status is pending.
4. Verify proposal.baseVersion equals trip.version.
5. Verify that the proposal is feasible.
6. Revalidate the proposal against current conditions.
7. Preserve completed activities and fixed commitments.
8. Preserve actual spending and disruption history.
9. Replace the committed itinerary with the proposal.
10. Recalculate the budget.
11. Mark the proposal accepted.
12. Increment trip version.
13. Append a recovery_accepted history event.
14. Return the updated trip.

Response: 200 OK

```json
{
  "success": true,
  "message": "Recovery accepted successfully",
  "data": {
    "trip": {}
  }
}
```

Stale, rejected, superseded or previously accepted
proposals must not be committed again.

## 15. Reject Recovery API

Method: POST
Endpoint:
/api/trips/:tripId/recovery/:proposalId/reject

Purpose:

Reject a pending recovery proposal without committing
its proposed itinerary.

Request body:

```json
{
  "expectedVersion": 2
}
```

Backend responsibilities:

- Verify trip version and proposal status.
- Mark the proposal rejected.
- Preserve the committed itinerary.
- Preserve actual expenditure.
- Preserve all applicable disruptions.
- Revalidate the committed itinerary.
- Set trip status according to current feasibility.
- Append a recovery_rejected history event.

Response: 200 OK

```json
{
  "success": true,
  "message": "Recovery proposal rejected",
  "data": {
    "trip": {}
  }
}
```

Rejecting a proposal does not increment the committed
itinerary version because its schedule is unchanged.

Rejecting a proposal does not resolve a disruption.

## 16. Weather Forecast API

Method: GET
Endpoint: /api/weather

Required query parameters:

- startDate
- numberOfDays

Example:

GET /api/weather?startDate=2027-01-10&numberOfDays=3

Purpose:

Retrieve normalized Hyderabad weather forecasts from
Open-Meteo.

Response: 200 OK

```json
{
  "success": true,
  "message": "Weather information retrieved",
  "data": {
    "city": "Hyderabad",
    "timezone": "Asia/Kolkata",
    "source": "open_meteo",
    "forecast": [],
    "warnings": []
  }
}
```

Each forecast entry follows the Weather schema.

If the requested dates are outside the forecast horizon,
return an empty or partial forecast with explicit warnings.

If the external service is unavailable, return source
"unavailable", an empty forecast and explicit warnings.

Do not silently substitute simulated weather for a
live forecast.

Simulated weather is allowed only in explicitly labelled
demonstration and evaluation scenarios.

## 17. Evaluation Scenario API

Method: GET
Endpoint: /api/evaluation/scenarios

Purpose:

Retrieve predefined reproducible evaluation scenarios.

Response: 200 OK

```json
{
  "success": true,
  "message": "Evaluation scenarios retrieved",
  "data": {
    "scenarios": [],
    "count": 0
  }
}
```

Each scenario follows the EvaluationScenario schema.

## 18. Run Evaluation API

Method: POST
Endpoint: /api/evaluation/run

Purpose:

Compare the popularity-ranked baseline with the proposed
constraint-aware generation and recovery algorithm.

Request body:

```json
{
  "scenarioIds": ["SCN001", "SCN002"]
}
```

An empty scenarioIds array means run all available
evaluation scenarios.

Backend responsibilities:

- Load the selected scenarios.
- Use identical datasets for both algorithms.
- Use identical traveler requirements.
- Use identical travel estimates.
- Use identical disruption conditions.
- Execute scenario events in sequence.
- Measure algorithm execution time.
- Evaluate both algorithms with the shared validator.
- Record successful and unsuccessful recovery attempts.
- Calculate metrics from actual execution results.

Response: 200 OK

```json
{
  "success": true,
  "message": "Evaluation completed",
  "data": {
    "results": [],
    "scenarioCount": 2,
    "algorithms": [
      "popularity_baseline",
      "proposed"
    ]
  }
}
```

Each result follows the EvaluationResult schema.

Evaluation metrics:

- constraintSatisfactionRate
- hardViolationCount
- preservationRate
- recoverySuccessRate
- replanningTimeMs
- activityCoverageRate
- recoveryAttempts
- successfulRecoveries

The frontend must display returned metrics without
inventing values or recalculating algorithm outcomes.

Evaluation runs must not modify stored traveler trips.

## 19. Version Conflict Handling

All state-changing requests must include expectedVersion.

Example:

```json
{
  "expectedVersion": 2
}
```

If the current trip version is 3:

Response: 409 Conflict

```json
{
  "success": false,
  "message": "Trip state has changed",
  "error": {
    "code": "VERSION_CONFLICT",
    "details": {
      "expectedVersion": 2,
      "currentVersion": 3
    }
  }
}
```

Frontend responsibilities:

1. Retrieve the latest trip using GET /api/trips/:tripId.
2. Refresh the dashboard.
3. Inform the user that the trip state has changed.
4. Do not automatically replay a state-changing request.

The backend must perform version checks atomically
when committing changes.

## 20. Trip State Transitions

Initial generation:

feasible

Disruption with hard violations:

disrupted

Feasible recovery proposal available:

recovery_pending

Recovery accepted:

feasible

Recovery rejected:

feasible or disrupted, depending on validation

No feasible recovery found:

no_feasible_recovery

All scheduled active activities completed:

completed

A pending proposal is not evidence that the committed
itinerary is feasible.

The trip.validation field always describes the committed
itinerary.

The proposal.validation field describes the proposed
itinerary.

## 21. Frontend Responsibilities

The frontend must:

- Collect and validate basic traveler inputs.
- Send requests using the agreed field names.
- Display loading indicators during API requests.
- Display backend error messages.
- Render itinerary days and activities.
- Display actual spending and remaining budget.
- Display simulated crowd labels.
- Display weather data sources.
- Display committed itinerary feasibility.
- Display recovery level and attempted levels.
- Display before-and-after recovery changes.
- Provide accept and reject controls.
- Disable duplicate submissions while requests are pending.
- Handle version conflicts.
- Display evaluation results.

The frontend must not:

- Generate independent itineraries.
- Calculate authoritative budget values.
- Perform independent constraint optimization.
- Automatically accept recovery proposals.
- Modify completed or fixed activities.
- Present simulated data as live information.
- Present a proposed itinerary as committed before acceptance.

## 22. Backend Responsibilities

The backend must:

- Validate every incoming request.
- Manage attraction and scenario datasets.
- Implement constraint-aware itinerary generation.
- Implement the shared constraint validator.
- Implement weighted scoring.
- Implement hierarchical recovery.
- Manage sequential disruption state.
- Calculate authoritative budget values.
- Preserve completed and fixed activities.
- Persist trip state.
- Enforce version consistency.
- Integrate weather and travel data.
- Execute reproducible baseline comparisons.
- Return consistent JSON responses.
- Handle failures without exposing sensitive credentials.

## 23. Integration Rules

- All endpoint paths are case-sensitive by contract.
- All JSON field names use camelCase.
- The frontend must use VITE_API_BASE_URL.
- Production frontend origin must be configured through
  the backend FRONTEND_URL environment variable.
- Database credentials must never be sent to the frontend.
- MongoDB internal fields must not appear in public
  API responses.
- Both developers must agree before changing an endpoint
  or data schema.
- Mock responses must follow the same API contract.
- Mock results must be clearly identified during development.

## 24. MVP Scope Restrictions

The API will not include:

- User authentication
- User registration
- Hotel booking
- Ticket booking
- Payment processing
- Chatbots
- Multi-city itinerary generation
- Live crowd tracking
- Social networking

These features are outside the finalized MVP scope.

## 25. Contract Change Policy

This document and DATA_SCHEMA.md are the shared
technical specifications for SmartTrip.

The frontend and backend must remain compatible with
these specifications.

Any required change must be communicated to both
developers before implementation.

All JSON examples are illustrative.

Empty objects and arrays used to abbreviate nested
entities must be replaced with complete schema-compliant
objects in actual API responses.
