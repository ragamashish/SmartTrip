import {
  requireAllowedKeys,
  requireKeys,
  requireObjectBody,
} from "../middleware/requestValidation.js";
import { NotFoundServiceError, ValidationServiceError } from "../services/serviceErrors.js";

const METRIC_RANGES = {
  constraintSatisfactionRate: [0, 100],
  preservationRate: [0, 100],
  recoverySuccessRate: [0, 100],
  activityCoverageRate: [0, 100],
};
const RECOVERY_LEVELS = ["local", "same_day", "cross_day", "none"];

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isNullableNumber(value) {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isEvaluationResult(result) {
  if (
    !result ||
    typeof result.evaluationId !== "string" ||
    typeof result.scenarioId !== "string" ||
    !["popularity_baseline", "proposed"].includes(result.algorithm) ||
    !result.metrics ||
    typeof result.metrics !== "object" ||
    !result.recoveryLevelCounts ||
    typeof result.recoveryLevelCounts !== "object" ||
    !Array.isArray(result.eventResults) ||
    (result.createdAt !== null &&
      (typeof result.createdAt !== "string" ||
        !Number.isFinite(Date.parse(result.createdAt))))
  ) {
    return false;
  }
  for (const [field, [minimum, maximum]] of Object.entries(METRIC_RANGES)) {
    const value = result.metrics[field];
    if (
      !isNullableNumber(value) ||
      (value !== null && (value < minimum || value > maximum))
    ) {
      return false;
    }
  }
  if (
    !isNullableNumber(result.metrics.hardViolationCount) ||
    (result.metrics.hardViolationCount !== null &&
      !isNonNegativeInteger(result.metrics.hardViolationCount)) ||
    !isNullableNumber(result.metrics.replanningTimeMs) ||
    (result.metrics.replanningTimeMs !== null &&
      result.metrics.replanningTimeMs < 0) ||
    !isNonNegativeInteger(result.metrics.recoveryAttempts) ||
    !isNonNegativeInteger(result.metrics.successfulRecoveries)
  ) {
    return false;
  }
  return RECOVERY_LEVELS.every((level) =>
    isNonNegativeInteger(result.recoveryLevelCounts[level])
  );
}

export function createEvaluationController({ listScenarios, runEvaluation }) {
  return {
    listScenarios: async (_request, response) => {
      const scenarios = await listScenarios();
      if (!Array.isArray(scenarios)) {
        throw new TypeError("Scenario provider did not return an array");
      }
      return response.status(200).json({
        success: true,
        message: "Evaluation scenarios retrieved",
        data: { scenarios, count: scenarios.length },
      });
    },

    run: async (request, response) => {
      const body = requireObjectBody(request.body);
      requireAllowedKeys(body, ["scenarioIds"]);
      requireKeys(body, ["scenarioIds"]);
      if (
        !Array.isArray(body.scenarioIds) ||
        body.scenarioIds.some(
          (id) => typeof id !== "string" || id.trim().length === 0
        ) ||
        new Set(body.scenarioIds).size !== body.scenarioIds.length
      ) {
        throw new ValidationServiceError(
          "scenarioIds must be an array of unique non-empty strings"
        );
      }
      const scenarios = await listScenarios();
      const knownIds = new Set(scenarios.map((scenario) => scenario.scenarioId));
      const missing = body.scenarioIds.find((id) => !knownIds.has(id));
      if (missing !== undefined) {
        throw new NotFoundServiceError("Scenario", "SCENARIO_NOT_FOUND", {
          key: "scenarioId",
          value: missing,
        });
      }
      const result = await runEvaluation(body.scenarioIds);
      if (
        !result ||
        !Array.isArray(result.results) ||
        !Number.isSafeInteger(result.scenarioCount) ||
        result.scenarioCount < 0 ||
        !Array.isArray(result.algorithms) ||
        result.algorithms.length !== 2 ||
        new Set(result.algorithms).size !== 2 ||
        !result.algorithms.includes("popularity_baseline") ||
        !result.algorithms.includes("proposed") ||
        result.results.some((item) => !isEvaluationResult(item))
      ) {
        throw new TypeError("Evaluation service returned an invalid result");
      }
      return response.status(200).json({
        success: true,
        message: "Evaluation completed",
        data: result,
      });
    },
  };
}
