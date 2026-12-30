import {
  requireAllowedKeys,
  requireKeys,
  requireObjectBody,
} from "../middleware/requestValidation.js";
import {
  validateActivityCompletion,
  validateDisruptionInput,
  validateExpectedVersion,
  validatePreferences,
  validateProposalIdentifiers,
  validateTripId,
} from "../services/tripValidation.js";

const PREFERENCE_FIELDS = [
  "city",
  "startDate",
  "numberOfDays",
  "totalBudget",
  "interests",
  "dailyStartTime",
  "dailyEndTime",
  "startLocation",
  "accessibilityRequirements",
  "crowdTolerance",
  "crowdConstraintMandatory",
  "weatherConstraintMandatory",
  "fixedCommitments",
];
const COMPLETION_FIELDS = [
  "expectedVersion",
  "actualCost",
  "completedDate",
  "completedTime",
];
const DISRUPTION_FIELDS = [
  "expectedVersion",
  "type",
  "source",
  "affectedActivityIds",
  "affectedAttractionIds",
  "date",
  "startTime",
  "endTime",
  "details",
];

function success(response, message, data, status = 200) {
  return response.status(status).json({ success: true, message, data });
}

export function createTripController(tripService) {
  return {
    generate: async (request, response) => {
      const preferences = requireObjectBody(request.body);
      requireAllowedKeys(preferences, PREFERENCE_FIELDS, "preferences");
      requireKeys(preferences, PREFERENCE_FIELDS, "preferences");
      validatePreferences(preferences);
      const trip = await tripService.createTrip(preferences);
      return success(response, "Itinerary generated successfully", { trip }, 201);
    },

    get: async (request, response) => {
      validateTripId(request.params.tripId);
      const trip = await tripService.getTrip(request.params.tripId);
      return success(response, "Trip retrieved successfully", { trip });
    },

    completeActivity: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, COMPLETION_FIELDS);
      requireKeys(body, COMPLETION_FIELDS);
      validateTripId(request.params.tripId);
      validateActivityCompletion({
        activityId: request.params.activityId,
        ...body,
      });
      const trip = await tripService.completeActivity({
        tripId: request.params.tripId,
        activityId: request.params.activityId,
        ...body,
      });
      return success(response, "Activity completed successfully", { trip });
    },

    applyDisruption: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, DISRUPTION_FIELDS);
      requireKeys(body, DISRUPTION_FIELDS);
      const { expectedVersion, ...disruption } = body;
      validateTripId(request.params.tripId);
      validateExpectedVersion(expectedVersion);
      validateDisruptionInput(disruption);
      const result = await tripService.applyDisruption({
        tripId: request.params.tripId,
        expectedVersion,
        disruption,
      });
      const message = !result.recoveryRequired
        ? "Disruption recorded; recovery not required"
        : result.proposal?.isFeasible
          ? "Disruption recorded and recovery proposed"
          : "Disruption recorded but recovery failed";
      return success(response, message, result);
    },

    retryRecovery: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, ["expectedVersion"]);
      requireKeys(body, ["expectedVersion"]);
      validateTripId(request.params.tripId);
      validateExpectedVersion(body.expectedVersion);
      const result = await tripService.retryRecovery({
        tripId: request.params.tripId,
        expectedVersion: body.expectedVersion,
      });
      return success(response, "Recovery attempt completed", result);
    },

    acceptRecovery: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, ["expectedVersion"]);
      requireKeys(body, ["expectedVersion"]);
      validateTripId(request.params.tripId);
      validateProposalIdentifiers(request.params.proposalId, body.expectedVersion);
      const trip = await tripService.acceptRecovery({
        tripId: request.params.tripId,
        proposalId: request.params.proposalId,
        expectedVersion: body.expectedVersion,
      });
      return success(response, "Recovery accepted successfully", { trip });
    },

    rejectRecovery: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, ["expectedVersion"]);
      requireKeys(body, ["expectedVersion"]);
      validateTripId(request.params.tripId);
      validateProposalIdentifiers(request.params.proposalId, body.expectedVersion);
      const trip = await tripService.rejectRecovery({
        tripId: request.params.tripId,
        proposalId: request.params.proposalId,
        expectedVersion: body.expectedVersion,
      });
      return success(response, "Recovery proposal rejected", { trip });
    },
  };
}
