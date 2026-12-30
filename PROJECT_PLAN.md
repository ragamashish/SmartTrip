
# SmartTrip - Master Project Plan

## 1. Project Information

Project Name: SmartTrip

Project Title:
Adaptive Multi-Day Itinerary Optimization with
Sequential Disruption Recovery

Team: TEAM PASS

Team Members:
- M. Prathyusha
- K. Thanusri
- S. Mukesh
- R. Ashish

Development Target: 24-hour MVP

## 2. Problem Statement

Travelers following multi-day itineraries frequently
encounter unexpected disruptions such as adverse weather,
overcrowding, unexpected expenses, attraction closures
and accessibility mismatches.

Modifying one activity may introduce scheduling,
budget or travel conflicts across subsequent activities
and days.

Regenerating an entire itinerary unnecessarily disturbs
activities that remain feasible.

The problem is to adapt the remaining itinerary to
successive disruptions while satisfying mandatory
constraints and minimizing unnecessary modifications.

## 3. Proposed Solution

Develop a constraint-aware multi-day itinerary planning
system that generates personalized itineraries and
adapts them to sequential disruptions through
hierarchical recovery.

Recovery levels:

1. Local Repair
   Replace the affected activity with minimal changes.

2. Same-Day Repair
   Rearrange remaining activities within the affected day.

3. Cross-Day Repair
   Rearrange remaining activities across trip days.

Every candidate must be validated against the entire
remaining itinerary.

Escalate only when a feasible candidate cannot be
found at the current recovery level within search limits.

If recovery fails, return explicit conflicts without
silently relaxing mandatory constraints.

## 4. Finalized MVP Scope

- Hyderabad as the supported city.
- 20-30 curated attractions.
- Two-day and three-day itineraries.
- Personalized traveler requirements.
- Constraint-aware itinerary generation.
- Open-Meteo weather integration.
- Simulated crowd estimates.
- Estimated travel duration and distance.
- Five supported disruption types.
- Three-level hierarchical recovery.
- Sequential disruption handling.
- Actual expenditure and remaining budget tracking.
- Recovery acceptance and rejection.
- Interactive itinerary dashboard.
- Map visualization.
- Baseline algorithm comparison.
- Reproducible evaluation scenarios.
- Deployed frontend and backend.

## 5. Out of Scope

- Authentication and registration.
- Hotel and ticket booking.
- Payment processing.
- Chatbots.
- Multi-city planning.
- Mobile applications.
- Live crowd tracking.
- Machine learning model training.
- Social networking.

## 6. Technology Stack

Frontend:
- React
- Vite
- Tailwind CSS
- Leaflet
- OpenStreetMap

Backend:
- Node.js
- Express.js
- JavaScript
- MongoDB Atlas
- Mongoose

Algorithms:
- Constraint filtering
- Weighted scoring
- Bounded candidate search
- Hierarchical recovery
- Popularity-ranked baseline

External Services:
- Open-Meteo
- OSRM

Development Tools:
- Visual Studio Code
- Git
- GitHub
- Postman

Deployment:
- Vercel: Frontend
- Render: Backend
- MongoDB Atlas: Database

## 7. Development Responsibilities

### Person 1 - R. Ashish: Core Algorithms and Integration Lead

- Shared internal module contracts and algorithm utilities.
- Constraint validation, weighted scoring and itinerary generation.
- Local, same-day and cross-day recovery.
- Sequential disruption compatibility and core algorithm tests.
- Technical integration, shared documentation and merge coordination.

### Person 2 - Existing Frontend Developer

- Traveler preference form, itinerary dashboard and attraction visualization.
- Interactive map, budget dashboard and disruption controls.
- Recovery comparison, acceptance and rejection interfaces.
- Evaluation dashboard, API integration, frontend testing and Vercel deployment.

### Person 3 - Data and Evaluation Developer

- Attraction dataset and reproducible disruption scenarios.
- Open-Meteo weather service, OSRM travel service and estimated fallback.
- Deterministic simulated crowd service.
- Popularity-ranked baseline and evaluation engine.
- Data, external service and evaluation tests.

### Person 4 - Application Backend Developer

- MongoDB Atlas, Mongoose models and database integration.
- REST APIs, controllers, routes and backend configuration.
- Sequential trip-state management, actual expenditure and version consistency.
- Recovery proposal persistence, acceptance and rejection.
- API and database tests, Render backend deployment coordination.

The existing frontend developer retains all completed work. Names for Persons 2-4 are to be confirmed by the team. Developers must coordinate shared interfaces and avoid duplicating another person's modules.

## 8. GitHub Workflow

Repository:
https://github.com/ragamashish/SmartTrip

Branches:

main: Stable and integrated application.

backend-dev: Person 1 core algorithms and backend integration (existing).

frontend-dev: Person 2 frontend development (existing).

data-dev: Person 3 data, services and evaluation (planned).

api-dev: Person 4 REST APIs, database and trip state (planned).

Rules:
- Work on assigned development branches and owned files.
- Preserve existing work when synchronizing branches.
- Commit completed modules regularly.
- Never commit environment secrets.
- Coordinate changes to shared specifications.
- Ashish coordinates reviewed backend merges into backend-dev and verified integration into main.
- Never force-push shared branches.

## 9. Shared Technical Specifications

- docs/DATA_SCHEMA.md
- docs/API_CONTRACT.md
- docs/MODULE_CONTRACT.md (proposed, pending team agreement)
- docs/mock/

These files define shared data structures, public REST APIs, internal module interfaces and frontend mock responses.

All four developers must follow the agreed specifications.

### Four-person coordination before parallel development

- Review and agree on the internal module contract.
- Update the master progress tracker.
- Add remaining collaborators and create planned branches.
- Synchronize existing work without overwriting it.
- Distribute shared documents and deployment URL.
- Verify each developer's setup.

Frontend work using mocks, attraction research and environment verification may continue during coordination.

## 10. Development Roadmap

### Stage 1 - Project Initialization

Owner: Ashish (existing foundation); all members for remaining coordination.

- Verify development environment.
- Create shared GitHub repository.
- Configure collaborator access.
- Initialize local repository.
- Create development branches.
- Initialize Express backend.
- Define shared data schemas.
- Define REST API contracts.
- Prepare frontend mock responses.
- Create project plan and progress tracker.
- Deploy initial backend.

### Stage 2 - Attraction Dataset

Owner: Person 3.

- Define attraction dataset structure.
- Collect 20-30 Hyderabad attractions.
- Record location coordinates.
- Record estimated visit costs.
- Record opening hours.
- Record visit durations.
- Record accessibility information.
- Define weather suitability.
- Define simulated crowd attributes.
- Validate dataset consistency.

Output:
backend/data/attractions.json

### Stage 3 - Constraint Validation Engine

Owner: Person 1.

Implement validation for:

- Total budget.
- Actual expenditure.
- Remaining estimated expenses.
- Mandatory accessibility.
- Attraction opening hours.
- Daily time limits.
- Activity overlap.
- Travel time.
- Attraction availability.
- Mandatory weather suitability.
- Mandatory crowd tolerance.
- Fixed commitments.
- Completed activity preservation.
- Duplicate attractions.

Output:
backend/algorithms/validator.js

### Stage 4 - Itinerary Generation Engine

Owner: Person 1.

- Validate traveler preferences.
- Filter incompatible attractions.
- Calculate weighted preference scores.
- Estimate travel requirements.
- Schedule activities across days.
- Respect fixed commitments.
- Apply bounded candidate search.
- Validate complete generated itinerary.
- Return explicit conflicts when generation fails.

Outputs:
backend/algorithms/scoring.js
backend/algorithms/generator.js

### Stage 5 - Hierarchical Recovery Engine

Owner: Person 1.

- Identify affected activities.
- Apply disruption conditions.
- Implement local repair.
- Implement same-day repair.
- Implement cross-day repair.
- Validate all recovery candidates.
- Measure preservation and coverage.
- Return recovery explanations.
- Handle unsuccessful recovery.

Output:
backend/algorithms/recovery.js

### Stage 6 - Sequential Trip-State Management

Owner: Person 4, using Person 1 algorithms and shared utilities.

- Maintain latest committed itinerary.
- Track completed activities.
- Preserve fixed commitments.
- Record actual expenditure.
- Maintain remaining budget.
- Record disruption history.
- Maintain active disruption conditions.
- Generate recovery proposals.
- Accept or reject proposals.
- Enforce version consistency.
- Persist trip state using MongoDB.

### Stage 7 - REST APIs and External Integration

Owner: Person 4 for REST APIs; Person 3 for external services.

- Implement attraction endpoint.
- Implement itinerary generation endpoint.
- Implement trip retrieval endpoint.
- Implement activity completion endpoint.
- Implement disruption endpoint.
- Implement recovery retry endpoint.
- Implement recovery acceptance endpoint.
- Implement recovery rejection endpoint.
- Integrate Open-Meteo forecasts.
- Integrate OSRM travel estimates.
- Implement deterministic fallback travel estimates.
- Handle external service failures.
- Implement deterministic crowd simulation.

### Stage 8 - Baseline and Evaluation

Owner: Person 3, with Person 1 coordinating fair algorithm comparison.

- Implement popularity-ranked baseline.
- Create reproducible disruption scenarios.
- Use identical inputs for both algorithms.
- Use the same constraint validator.
- Evaluate successive disruption events.
- Record successful and unsuccessful outcomes.
- Calculate evaluation metrics.

Outputs:
backend/algorithms/baseline.js
backend/data/scenarios.json
backend/services/evaluationService.js

### Stage 9 - Testing and Integration

Owner: All four members; Person 1 coordinates integration.

- Test dataset validation.
- Test mandatory constraints.
- Test itinerary generation.
- Test all three recovery levels.
- Test successive disruptions.
- Test unexpected expenditure.
- Test fixed and completed activity preservation.
- Test unsuccessful recovery.
- Test stale recovery proposals.
- Test REST API responses.
- Integrate frontend and backend.
- Resolve integration errors.

### Stage 10 - Final Deployment and Demonstration

Owner: All four members; Person 2 handles frontend deployment, Person 4 handles backend/database, Person 3 verifies evaluation, Person 1 coordinates final integration.

- Deploy backend on Render.
- Configure MongoDB Atlas.
- Deploy frontend on Vercel.
- Configure production API URL.
- Configure production CORS.
- Verify deployed application.
- Execute demonstration scenarios.
- Record actual evaluation results.
- Update README with usage instructions.
- Prepare final demonstration.

### Parallel Development Rule

Stages remain the logical project roadmap, not a requirement that all developers wait for each previous stage. Use agreed interfaces, deterministic fixtures and mock responses to develop independently. Integrate only after dependencies are verified. The 24-hour MVP remains the target, not a guaranteed completion time.

## 11. Evaluation Metrics

- Constraint satisfaction rate.
- Hard constraint violation count.
- Unaffected activity preservation rate.
- Recovery success rate.
- Replanning execution time.
- Activity coverage rate.

All metrics must be calculated from actual execution.

No fabricated evaluation results are permitted.

## 12. Development Principles

1. Implement core algorithms before unnecessary features.
2. Keep algorithms independent of database operations.
3. Develop and test using local JSON datasets initially.
4. Validate each module before proceeding.
5. Use the same validator for baseline and proposed methods.
6. Never silently relax mandatory constraints.
7. Preserve completed activities and fixed commitments.
8. Process disruptions against the latest trip state.
9. Clearly label simulated and estimated information.
10. Maintain frontend and backend contract compatibility.

## 13. MVP Acceptance Criteria

The MVP is considered complete when:

- A user can generate a personalized multi-day itinerary.
- The generated itinerary satisfies mandatory constraints.
- A user can record completed activities and expenses.
- A user can introduce successive disruptions.
- The recovery engine attempts hierarchical repair.
- Recovery preserves completed and fixed activities.
- The user can accept or reject recovery proposals.
- Unsuccessful recovery produces explicit explanations.
- Budget values remain consistent across disruptions.
- Baseline and proposed algorithms can be compared.
- The frontend and backend are integrated.
- The application is accessible through deployment URLs.

## 14. Development Continuity

Before starting a new development session:

1. Read PROJECT_PLAN.md.
2. Read PROGRESS_TRACKER.md.
3. Review the shared contracts and current implementation.
4. Identify the next incomplete task.
5. Continue from that task without restarting the project.

After completing a module:

1. Verify its functionality.
2. Update the assigned progress record (FRONTEND_PROGRESS.md, DATA_PROGRESS.md or API_PROGRESS.md for Persons 2-4); Ashish maintains PROGRESS_TRACKER.md.
3. Commit the completed implementation.
4. Push changes to the assigned branch.

Do not mark a module complete without verification.