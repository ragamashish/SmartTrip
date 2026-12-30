import { ServiceError } from "../services/serviceErrors.js";

const CONTRACT_ERROR_CODES = new Set([
  "VALIDATION_ERROR",
  "TRIP_NOT_FOUND",
  "ACTIVITY_NOT_FOUND",
  "ATTRACTION_NOT_FOUND",
  "PROPOSAL_NOT_FOUND",
  "SCENARIO_NOT_FOUND",
  "VERSION_CONFLICT",
  "INVALID_ACTIVITY_STATUS",
  "INVALID_TRIP_STATE",
  "INVALID_PROGRESS",
  "INVALID_PROPOSAL_STATUS",
  "NO_FEASIBLE_ITINERARY",
  "DUPLICATE_OPERATION",
  "WEATHER_SERVICE_UNAVAILABLE",
  "DATABASE_UNAVAILABLE",
  "INTERNAL_SERVER_ERROR",
]);

export function notFoundHandler(_request, _response, next) {
  const error = new Error("Unknown API route");
  error.statusCode = 404;
  error.code = "INTERNAL_SERVER_ERROR";
  next(error);
}

export function createErrorHandler({ logger = console } = {}) {
  return function errorHandler(error, _request, response, _next) {
    const malformedJson = error?.type === "entity.parse.failed";
    if (malformedJson) {
      return response.status(400).json({
        success: false,
        message: "Request body must contain valid JSON",
        error: { code: "VALIDATION_ERROR", details: null },
      });
    }

    const tooLarge = error?.type === "entity.too.large";
    if (tooLarge) {
      return response.status(400).json({
        success: false,
        message: "Request body exceeds the allowed size",
        error: { code: "VALIDATION_ERROR", details: null },
      });
    }

    const serviceError = error instanceof ServiceError;
    const statusCode = serviceError
      ? error.statusCode
      : Number.isInteger(error?.statusCode) && error.statusCode >= 400
        ? error.statusCode
        : 500;
    const isInternal = statusCode >= 500;
    const proposedCode = serviceError ? error.code : error?.code;
    const code = CONTRACT_ERROR_CODES.has(proposedCode)
      ? proposedCode
      : "INTERNAL_SERVER_ERROR";
    const message = serviceError && !isInternal
      ? error.message
      : statusCode === 404
        ? "API route was not found"
        : statusCode === 503
          ? "A required service is temporarily unavailable"
          : "An unexpected error occurred";
    const details = serviceError && !isInternal ? error.details : null;

    if (isInternal) {
      logger.error?.("API request failed", {
        name: error?.name ?? "Error",
        code,
        statusCode,
      });
    }

    return response.status(statusCode).json({
      success: false,
      message,
      error: { code, details },
    });
  };
}
