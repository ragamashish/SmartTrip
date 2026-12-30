function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertLocationId(value, name) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty location identifier`);
  }
}

function validateTravelEstimate(estimate) {
  if (!isRecord(estimate)) {
    throw new TypeError("travel estimate must be an object");
  }

  if (!Number.isFinite(estimate.durationMinutes) || estimate.durationMinutes < 0) {
    throw new TypeError("travel estimate durationMinutes must be non-negative");
  }
  if (!Number.isFinite(estimate.distanceKm) || estimate.distanceKm < 0) {
    throw new TypeError("travel estimate distanceKm must be non-negative");
  }
  if (!Number.isInteger(estimate.estimatedCost) || estimate.estimatedCost < 0) {
    throw new TypeError("travel estimate estimatedCost must be a non-negative integer");
  }
  if (estimate.source !== "osrm" && estimate.source !== "estimated") {
    throw new TypeError("travel estimate source must be osrm or estimated");
  }
}

/**
 * Looks up a directed travel estimate and throws when that exact pair is absent.
 * No reverse-direction or estimated fallback is inferred.
 * @param {{travelMatrix: object, fromLocationId: string, toLocationId: string}} input
 * @returns {{durationMinutes: number, distanceKm: number, estimatedCost: number, source: "osrm"|"estimated"}}
 */
export function lookupTravelEstimate({
  travelMatrix,
  fromLocationId,
  toLocationId,
}) {
  assertLocationId(fromLocationId, "fromLocationId");
  assertLocationId(toLocationId, "toLocationId");
  if (!isRecord(travelMatrix)) {
    throw new TypeError("travelMatrix must be an object");
  }

  if (!Object.prototype.hasOwnProperty.call(travelMatrix, fromLocationId)) {
    throw new RangeError(
      `Missing travel estimate from ${fromLocationId} to ${toLocationId}`
    );
  }

  const destinations = travelMatrix[fromLocationId];
  if (
    !isRecord(destinations) ||
    !Object.prototype.hasOwnProperty.call(destinations, toLocationId)
  ) {
    throw new RangeError(
      `Missing travel estimate from ${fromLocationId} to ${toLocationId}`
    );
  }

  const estimate = destinations[toLocationId];
  validateTravelEstimate(estimate);
  return estimate;
}
