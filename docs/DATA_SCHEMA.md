
# SmartTrip - Data Schema Specification

## Project Information

Project: SmartTrip
Title: Adaptive Multi-Day Itinerary Optimization with
       Sequential Disruption Recovery
Team: TEAM PASS
Schema Version: 1.0.0

## 1. Purpose

This document defines the shared data structures used by
the SmartTrip frontend, backend, optimization algorithms,
recovery engine and database.

All implementations must follow these field names,
data types, allowed values and validation rules.

## 2. General Data Conventions

- JSON is the standard data exchange format.
- All monetary values are expressed in INR.
- Monetary values are non-negative integer rupees.
- All durations are expressed in minutes.
- Distances are expressed in kilometers.
- Dates use YYYY-MM-DD format.
- Local activity times use HH:mm (24-hour format).
- The trip timezone is Asia/Kolkata.
- System timestamps use ISO 8601 UTC format.
- All public entity identifiers are strings.
- Identifiers must remain unique and stable.
- Unknown optional values use null.
- Empty collections use [].
- Boolean values use true or false.
- Dataset estimates must not be presented as live data.

## 3. Attraction Schema

Storage: backend/data/attractions.json

Example:

```json
{
  "attractionId": "HYD001",
  "name": "Charminar",
  "city": "Hyderabad",
  "description": "Historic monument in Hyderabad",
  "categories": ["heritage", "culture"],
  "location": {
    "latitude": 17.3616,
    "longitude": 78.4747
  },
  "estimatedCost": 50,
  "durationMinutes": 90,
  "openingHours": {
    "monday": [["09:30", "17:30"]],
    "tuesday": [["09:30", "17:30"]],
    "wednesday": [["09:30", "17:30"]],
    "thursday": [["09:30", "17:30"]],
    "friday": [["09:30", "17:30"]],
    "saturday": [["09:30", "17:30"]],
    "sunday": [["09:30", "17:30"]]
  },
  "environment": "mixed",
  "accessibility": {
    "wheelchairAccessible": null,
    "lowWalkingRequired": null
  },
  "weatherSuitability": ["clear", "cloudy"],
  "popularityScore": 95,
  "baseCrowdLevel": "high",
  "isAvailable": true,
  "dataSource": "illustrative",
  "lastVerifiedAt": null
}
```

Allowed categories:

- heritage
- culture
- museum
- nature
- shopping
- entertainment
- religious
- food

Allowed environment values:

- indoor
- outdoor
- mixed

Allowed crowd levels:

- low
- medium
- high

Allowed weather conditions:

- clear
- cloudy
- rain
- heavy_rain
- thunderstorm
- extreme_heat
- unknown

Validation rules:

- attractionId must be unique.
- Latitude must be between -90 and 90.
- Longitude must be between -180 and 180.
- estimatedCost must be greater than or equal to zero.
- durationMinutes must be greater than zero.
- popularityScore must be between 0 and 100.
- Opening intervals must have start time before end time.
- An empty opening interval array means closed that day.
- null accessibility means unverified accessibility.
- Unknown accessibility cannot satisfy a mandatory
  accessibility requirement.
- Attraction availability can be overridden by disruptions.
- Dataset values must be verified before final evaluation.

## 4. Traveler Preferences Schema

Example:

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

Validation rules:

- city must be Hyderabad for the MVP.
- numberOfDays must be 2 or 3.
- totalBudget must be greater than zero.
- interests must contain supported categories.
- dailyStartTime must be before dailyEndTime.
- startDate must not be in the past when generating a trip.
- crowdTolerance must be low, medium or high.
- Accessibility requirements marked true are mandatory.
- Crowd tolerance is a soft preference unless
  crowdConstraintMandatory is true.
- Weather suitability is mandatory when
  weatherConstraintMandatory is true.
- Missing weather data must be explicitly identified.

## 5. Fixed Commitment Schema

Example:

```json
{
  "commitmentId": "FIX001",
  "title": "Pre-booked museum visit",
  "attractionId": "HYD005",
  "date": "2027-01-11",
  "startTime": "11:00",
  "endTime": "12:30",
  "location": {
    "latitude": 17.37,
    "longitude": 78.48
  },
  "estimatedCost": 300
}
```

Rules:

- Commitments must fall within the trip dates.
- Fixed commitments must not overlap.
- Fixed commitments cannot be moved or removed by recovery.
- Their cost and travel requirements must be included.
- attractionId may be null for a non-attraction commitment.
- Infeasible commitments must produce explicit conflicts.

## 6. Activity Schema

Example:

```json
{
  "activityId": "ACT001",
  "type": "attraction",
  "attractionId": "HYD001",
  "commitmentId": null,
  "name": "Charminar",
  "location": {
    "latitude": 17.3616,
    "longitude": 78.4747
  },
  "startTime": "10:00",
  "endTime": "11:30",
  "durationMinutes": 90,
  "estimatedCost": 50,
  "actualCost": null,
  "travelFromPrevious": {
    "durationMinutes": 20,
    "distanceKm": 4.2,
    "estimatedCost": 60,
    "source": "estimated"
  },
  "status": "upcoming",
  "isFixed": false,
  "crowdLevel": "medium",
  "crowdSource": "simulated",
  "weatherCondition": "clear",
  "weatherSource": "forecast",
  "completedAt": null
}
```

Allowed activity types:

- attraction
- commitment

Allowed activity statuses:

- upcoming
- completed
- disrupted
- cancelled

Allowed travel sources:

- osrm
- estimated

Allowed weather sources:

- forecast
- simulated
- unavailable

Rules:

- activityId must be unique within the trip.
- endTime must be later than startTime.
- durationMinutes must match the scheduled duration.
- Completed activities cannot be moved or removed.
- Fixed activities cannot be moved or removed.
- A completed activity must have an actualCost.
- Actual cost includes the activity and its inbound travel.
- Replaced activities receive new activity identifiers.
- Moved activities retain their existing identifiers.
- Cancelled activities are retained in history, not counted
  as active future visits.
- All travel durations and costs must be non-negative.

## 7. Itinerary Day Schema

Example:

```json
{
  "dayNumber": 1,
  "date": "2027-01-10",
  "activities": [],
  "estimatedActivityCost": 0,
  "estimatedTravelCost": 0,
  "totalEstimatedCost": 0,
  "totalTravelMinutes": 0,
  "totalActivityMinutes": 0
}
```

Rules:

- dayNumber starts from 1.
- Each day must have a unique date.
- Activities must be ordered by start time.
- Activities must not overlap.
- Travel time between activities must be included.
- Daily schedules must respect traveler time limits.
- Opening hours must accommodate the complete visit.
- Daily totals must be recalculated after modifications.
- Cancelled activities are excluded from daily totals.
- Each day starts from the specified startLocation,
  unless the current location is known for the active day.
- The MVP does not require a return journey to the hotel.

## 8. Budget Schema

Example:

```json
{
  "totalBudget": 5000,
  "actualSpent": 800,
  "remainingBudget": 4200,
  "estimatedRemainingCost": 3000,
  "projectedTotalCost": 3800,
  "budgetBuffer": 1200
}
```

Formulas:

remainingBudget =
  totalBudget - actualSpent

estimatedRemainingCost =
  sum of upcoming and disrupted active activity costs
  plus their estimated inbound travel costs

projectedTotalCost =
  actualSpent + estimatedRemainingCost

budgetBuffer =
  totalBudget - projectedTotalCost

Rules:

- Actual spending includes completed activity expenses,
  completed inbound travel and unexpected expenses.
- Actual expenses must not be counted twice.
- Completed activity estimates are excluded from
  estimatedRemainingCost.
- remainingBudget and budgetBuffer may be negative
  when a disruption causes a budget violation.
- A feasible itinerary must satisfy:

  projectedTotalCost <= totalBudget

- Accommodation, intercity transport and ordinary meals
  are excluded from the MVP budget unless explicitly
  represented as commitments or unexpected expenses.
- Budget calculations must be performed by the backend.

## 9. Disruption Schema

Example:

```json
{
  "disruptionId": "DIS001",
  "type": "weather",
  "source": "simulated",
  "affectedActivityIds": ["ACT003"],
  "affectedAttractionIds": [],
  "date": "2027-01-11",
  "startTime": "10:00",
  "endTime": "15:00",
  "details": {
    "weatherCondition": "heavy_rain"
  },
  "status": "active",
  "createdAt": "2027-01-10T12:00:00Z"
}
```

Allowed disruption types:

- weather
- crowd
- unexpected_expense
- attraction_unavailable
- accessibility

Allowed disruption sources:

- forecast
- simulated
- user_reported

Allowed disruption statuses:

- active
- resolved
- expired

Type-specific details:

Weather:

```json
{
  "weatherCondition": "heavy_rain"
}
```

Crowd:

```json
{
  "crowdLevel": "high"
}
```

Unexpected expense:

```json
{
  "amount": 700,
  "reason": "Unexpected transportation expense"
}
```

Attraction unavailable:

```json
{
  "isAvailable": false,
  "reason": "Temporary closure"
}
```

Accessibility:

```json
{
  "wheelchairAccessible": false,
  "lowWalkingRequired": null,
  "reason": "Accessibility facility unavailable"
}
```

Rules:

- Each disruption must have a unique disruptionId.
- affectedActivityIds identify impacted scheduled visits.
- affectedAttractionIds identify attractions whose
  conditions have changed.
- Empty target arrays mean trip-wide scope where applicable.
- Date and time fields define the affected interval.
- Date and time may be null for persistent conditions.
- Unexpected expenses are applied immediately and once.
- Completed activities remain unchanged.
- New disruptions must be evaluated together with all
  applicable existing disruptions.
- Previous disruptions must not be silently discarded.
- Accepting a recovery does not automatically remove
  an ongoing environmental disruption.

## 10. Constraint Violation Schema

Example:

```json
{
  "code": "BUDGET_EXCEEDED",
  "constraintType": "hard",
  "message": "Projected trip cost exceeds the total budget",
  "activityIds": [],
  "dayNumbers": [2, 3]
}
```

Allowed violation codes:

- BUDGET_EXCEEDED
- ACCESSIBILITY_MISMATCH
- ACCESSIBILITY_UNVERIFIED
- OUTSIDE_OPENING_HOURS
- OUTSIDE_DAILY_TIME_LIMIT
- ACTIVITY_OVERLAP
- INSUFFICIENT_TRAVEL_TIME
- ATTRACTION_UNAVAILABLE
- WEATHER_UNSUITABLE
- WEATHER_DATA_UNAVAILABLE
- CROWD_LIMIT_EXCEEDED
- FIXED_COMMITMENT_CONFLICT
- COMPLETED_ACTIVITY_MODIFIED
- DUPLICATE_ATTRACTION

Allowed constraint types:

- hard
- soft

## 11. Validation Result Schema

Example:

```json
{
  "isFeasible": true,
  "applicableHardConstraints": 20,
  "satisfiedHardConstraints": 20,
  "hardViolationCount": 0,
  "constraintSatisfactionRate": 100,
  "violations": [],
  "warnings": []
}
```

Rules:

- isFeasible is true only when no hard violations exist.
- Soft violations may affect optimization scores.
- Constraint satisfaction rate is calculated as:

  satisfiedHardConstraints /
  applicableHardConstraints * 100

- If no hard checks are applicable, the rate is null.
- Validation must cover the entire remaining itinerary.
- Completed and fixed activity preservation must be
  checked against the original trip state.
- Missing mandatory constraint information must not
  silently be treated as satisfied.
- The same validator must be used for both the proposed
  algorithm and the baseline.

## 12. Recovery Proposal Schema

Example:

```json
{
  "proposalId": "REC001",
  "tripId": "TRIP001",
  "baseVersion": 2,
  "disruptionId": "DIS001",
  "recoveryLevel": "local",
  "status": "pending",
  "isFeasible": true,
  "proposedItinerary": [],
  "proposedBudget": null,
  "validation": null,
  "changes": [],
  "preservationRate": 90,
  "replanningTimeMs": 25,
  "attemptedLevels": ["local"],
  "searchLimitReached": false,
  "explanation": "Replace the affected outdoor activity",
  "createdAt": "2027-01-10T12:00:00Z",
  "decidedAt": null
}
```

Allowed recovery levels:

- local
- same_day
- cross_day
- none

Allowed proposal statuses:

- pending
- accepted
- rejected
- superseded
- no_feasible_recovery

Recovery rules:

1. Attempt local repair.
2. If no feasible candidate is found within the search
   limit, attempt same-day repair.
3. If no feasible candidate is found within the search
   limit, attempt cross-day repair.
4. Validate the entire remaining itinerary at each level.
5. Return the best feasible candidate from the first
   successful recovery level.
6. Preserve completed and fixed activities.
7. Minimize unnecessary changes to unaffected activities.
8. Never silently relax mandatory constraints.
9. Return explicit conflicts when no feasible recovery
   is found.
10. Distinguish search-limit exhaustion from a proven
    absence of feasible solutions.
11. A proposal does not modify the committed itinerary
    until accepted.
12. A proposal is invalid if its baseVersion differs
    from the current trip version.
13. New trip mutations supersede older pending proposals.

A successful proposal must contain its complete proposed
itinerary, budget and validation result.

An unsuccessful proposal has recoveryLevel "none",
isFeasible false, no proposed itinerary and explicit
validation conflicts.

## 13. Recovery Change Schema

Example:

```json
{
  "changeType": "replaced",
  "oldActivityId": "ACT003",
  "newActivityId": "ACT009",
  "oldDayNumber": 2,
  "newDayNumber": 2,
  "oldStartTime": "11:00",
  "newStartTime": "11:00",
  "reason": "Outdoor activity affected by heavy rain"
}
```

Allowed change types:

- replaced
- rescheduled
- moved
- removed
- added

Rules:

- replaced means one attraction is substituted.
- rescheduled means timing changes within the same day.
- moved means the activity changes to another day.
- removed means an optional activity is dropped.
- added means a new activity is inserted.
- Missing old or new values must be null.
- Completed and fixed activities cannot be changed.
- Every modification must have an explanation.

## 14. Trip Schema

MongoDB collection: trips

Example:

```json
{
  "tripId": "TRIP001",
  "version": 1,
  "status": "feasible",
  "preferences": {},
  "itinerary": [],
  "budget": {},
  "progress": {
    "currentDayNumber": 1,
    "currentDate": "2027-01-10",
    "currentTime": "09:00",
    "currentLocation": {
      "latitude": 17.385,
      "longitude": 78.4867
    }
  },
  "disruptions": [],
  "recoveryProposals": [],
  "history": [],
  "validation": {},
  "createdAt": "2027-01-01T10:00:00Z",
  "updatedAt": "2027-01-01T10:00:00Z"
}
```

Allowed trip statuses:

- feasible
- disrupted
- recovery_pending
- no_feasible_recovery
- completed

Rules:

- tripId must be unique.
- version starts from 1.
- Version increments after each committed trip mutation,
  including activity completion, expense recording,
  disruption application and accepted recovery.
- A recovery proposal references the version after its
  disruption has been applied.
- Recovery proposal creation alone does not increment
  the itinerary state version.
- Only one pending recovery proposal is allowed.
- Completed activities are preserved.
- Actual expenses are preserved.
- All active disruptions are preserved.
- Recovery operates on the latest committed itinerary.
- Rejecting a proposal must not undo the disruption
  or actual expenses.
- Rejected recovery must not mark an invalid itinerary
  as feasible.
- Trip status must reflect current validation results.
- Progress time must never move backward.
- The progress cursor can use controlled simulated time
  for reproducible demonstration scenarios.

## 15. Trip History Schema

Example:

```json
{
  "eventId": "EVT001",
  "eventType": "recovery_accepted",
  "previousVersion": 2,
  "newVersion": 3,
  "referenceId": "REC001",
  "details": {},
  "createdAt": "2027-01-10T12:05:00Z"
}
```

Allowed event types:

- trip_generated
- activity_completed
- expense_recorded
- disruption_applied
- disruption_resolved
- recovery_proposed
- recovery_accepted
- recovery_rejected
- recovery_failed
- trip_completed

Rules:

- History records are append-only.
- Events without a version change use identical previous
  and new version values.
- The initial trip event has previousVersion null.
- Expense history must contain the expense amount.
- Recovery acceptance history must contain its changes.
- History must support sequential disruption tracking.

## 16. Weather Schema

Example:

```json
{
  "date": "2027-01-10",
  "startTime": "12:00",
  "endTime": "13:00",
  "condition": "rain",
  "temperatureCelsius": 27,
  "precipitationProbability": 80,
  "source": "open_meteo",
  "fetchedAt": "2027-01-10T03:00:00Z"
}
```

Allowed sources:

- open_meteo
- simulated
- unavailable

Rules:

- Forecast data is not guaranteed actual weather.
- Forecasts must be mapped to supported weather conditions.
- Forecast intervals must use the trip timezone.
- Missing forecast data must be explicitly indicated.
- Simulated weather must be clearly labelled.
- Forecasts outside the available horizon are unavailable.
- The backend must not fabricate live weather information.

## 17. Crowd Estimate Schema

Example:

```json
{
  "attractionId": "HYD001",
  "date": "2027-01-10",
  "startTime": "10:00",
  "endTime": "12:00",
  "crowdLevel": "high",
  "source": "simulated"
}
```

Rules:

- All crowd estimates in the MVP are simulated.
- Crowd estimates may depend on time, day and popularity.
- Simulation must be deterministic for evaluation.
- The frontend must display the simulated data label.
- Active crowd disruptions override base estimates.

## 18. Evaluation Scenario Schema

Storage: backend/data/scenarios.json

Example:

```json
{
  "scenarioId": "SCN001",
  "name": "Sequential weather and expense disruption",
  "description": "Rain followed by unexpected spending",
  "preferences": {},
  "events": [
    {
      "sequence": 1,
      "type": "disruption",
      "payload": {}
    },
    {
      "sequence": 2,
      "type": "accept_recovery_if_feasible",
      "payload": {}
    },
    {
      "sequence": 3,
      "type": "disruption",
      "payload": {}
    }
  ]
}
```

Allowed event types:

- activity_completion
- disruption
- accept_recovery_if_feasible
- reject_recovery

Rules:

- Events must be processed in sequence order.
- Both algorithms receive identical scenario inputs.
- Both algorithms use identical attraction data,
  travel estimates and disruption conditions.
- Recovery must use the latest state after previous events.
- Evaluation must include unsuccessful recovery cases.

## 19. Evaluation Result Schema

Example structure:

```json
{
  "evaluationId": "EVAL001",
  "scenarioId": "SCN001",
  "algorithm": "proposed",
  "metrics": {
    "constraintSatisfactionRate": null,
    "hardViolationCount": null,
    "preservationRate": null,
    "recoverySuccessRate": null,
    "replanningTimeMs": null,
    "activityCoverageRate": null,
    "recoveryAttempts": 0,
    "successfulRecoveries": 0
  },
  "recoveryLevelCounts": {
    "local": 0,
    "same_day": 0,
    "cross_day": 0,
    "none": 0
  },
  "eventResults": [],
  "createdAt": null
}
```

Allowed algorithms:

- popularity_baseline
- proposed

Metric definitions:

Constraint satisfaction rate:

  Satisfied applicable hard checks /
  Total applicable hard checks * 100

Hard violation count:

  Number of failed hard constraint checks.

Preservation rate:

  Unaffected remaining activities preserved without
  attraction, date or time changes /
  Original unaffected remaining activities * 100

Recovery success rate:

  Feasible recovery attempts /
  Total recovery attempts * 100

Replanning time:

  Measured algorithm execution time in milliseconds.

Activity coverage rate:

  Original remaining visit slots fulfilled by retained
  or replacement activities /
  Original remaining visit slots * 100

Rules:

- Coverage is capped at 100 percent.
- Additional activities cannot inflate coverage.
- Failed recovery attempts must be included.
- Undefined ratios use null, not fabricated percentages.
- Evaluation metrics must be calculated from actual runs.
- Timing must use the same measurement boundaries
  for both algorithms.
- Algorithm-only timing excludes external API latency.
- Per-event outcomes must be retained for comparison.

## 20. MongoDB Storage Strategy

Primary collection:

- trips

Embedded data:

- Traveler preferences
- Fixed commitments
- Itinerary days
- Activities
- Budget
- Progress
- Disruptions
- Recovery proposals
- Validation results
- Trip history

Local JSON datasets:

- backend/data/attractions.json
- backend/data/scenarios.json

External data:

- Open-Meteo weather forecasts
- OSRM travel duration and distance estimates

MongoDB requirements:

- Unique index on tripId.
- Automatic createdAt and updatedAt timestamps.
- Atomic trip state updates.
- Version checks to prevent stale recovery acceptance.
- MongoDB internal identifiers must not replace the
  public entity identifiers in API responses.

## 21. Global System Invariants

1. Completed activities must remain unchanged.
2. Fixed commitments must remain unchanged.
3. Actual expenditure must never be silently reset.
4. Mandatory constraints must never be silently relaxed.
5. All applicable disruptions must be considered.
6. Recovery must use the latest committed trip state.
7. Every proposed itinerary must undergo validation.
8. Unsuccessful recovery must be explicitly reported.
9. Unaffected activities should be preserved wherever
   feasible.
10. Simulated and estimated data must be clearly labelled.
11. Frontend and backend must use identical field names.
12. Evaluation results must not be fabricated.

## 22. Schema Change Policy

This document is the shared data contract between the
frontend and backend developers.

Any modification to field names, data types, allowed
values or entity structures must be communicated to
both developers before implementation.

The API contract must remain consistent with this
data schema.

All example values in this document are illustrative
and are not verified attraction facts or measured
algorithm performance.
