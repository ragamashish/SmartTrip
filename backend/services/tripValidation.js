import { isValidDate, isValidTime, timeToMinutes } from "../utils/dateTimeUtils.js";
import { ValidationServiceError } from "./serviceErrors.js";

const CATEGORIES = new Set([
  "heritage",
  "culture",
  "museum",
  "nature",
  "shopping",
  "entertainment",
  "religious",
  "food",
]);
const WEATHER_CONDITIONS = new Set([
  "clear",
  "cloudy",
  "rain",
  "heavy_rain",
  "thunderstorm",
  "extreme_heat",
  "unknown",
]);
const CROWD_LEVELS = new Set(["low", "medium", "high"]);
const DISRUPTION_TYPES = new Set([
  "weather",
  "crowd",
  "unexpected_expense",
  "attraction_unavailable",
  "accessibility",
]);
const DISRUPTION_SOURCES = new Set(["forecast", "simulated", "user_reported"]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value, name) {
  if (!isRecord(value)) {
    throw new ValidationServiceError(`${name} must be an object`);
  }
}

function requireIdentifier(value, name) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationServiceError(`${name} must be a non-empty string`);
  }
}

export function validateTripId(tripId) {
  requireIdentifier(tripId, "tripId");
}

export function validateExpectedVersion(expectedVersion) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw new ValidationServiceError("expectedVersion must be a positive safe integer");
  }
}

export function validatePreferences(preferences) {
  requireRecord(preferences, "preferences");
  const validLocation = (location) =>
    isRecord(location) &&
    Number.isFinite(location.latitude) &&
    location.latitude >= -90 &&
    location.latitude <= 90 &&
    Number.isFinite(location.longitude) &&
    location.longitude >= -180 &&
    location.longitude <= 180;

  if (
    preferences.city !== "Hyderabad" ||
    !isValidDate(preferences.startDate) ||
    ![2, 3].includes(preferences.numberOfDays) ||
    !Number.isSafeInteger(preferences.totalBudget) ||
    preferences.totalBudget <= 0 ||
    !Array.isArray(preferences.interests) ||
    preferences.interests.some((interest) => !CATEGORIES.has(interest)) ||
    !isValidTime(preferences.dailyStartTime) ||
    !isValidTime(preferences.dailyEndTime) ||
    timeToMinutes(preferences.dailyStartTime) >= timeToMinutes(preferences.dailyEndTime) ||
    !validLocation(preferences.startLocation) ||
    !isRecord(preferences.accessibilityRequirements) ||
    typeof preferences.accessibilityRequirements.wheelchairAccessible !== "boolean" ||
    typeof preferences.accessibilityRequirements.lowWalkingRequired !== "boolean" ||
    !CROWD_LEVELS.has(preferences.crowdTolerance) ||
    typeof preferences.crowdConstraintMandatory !== "boolean" ||
    typeof preferences.weatherConstraintMandatory !== "boolean" ||
    !Array.isArray(preferences.fixedCommitments)
  ) {
    throw new ValidationServiceError("preferences do not satisfy TravelerPreferences");
  }
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const todayParts = Object.fromEntries(
    dateParts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  if (preferences.startDate < today) {
    throw new ValidationServiceError("startDate must not be in the past in Asia/Kolkata");
  }

  for (const [index, commitment] of preferences.fixedCommitments.entries()) {
    requireRecord(commitment, `fixedCommitments[${index}]`);
    if (
      typeof commitment.commitmentId !== "string" ||
      commitment.commitmentId.trim().length === 0 ||
      typeof commitment.title !== "string" ||
      commitment.title.trim().length === 0 ||
      !isValidDate(commitment.date) ||
      !isValidTime(commitment.startTime) ||
      !isValidTime(commitment.endTime) ||
      timeToMinutes(commitment.startTime) >= timeToMinutes(commitment.endTime) ||
      !validLocation(commitment.location) ||
      !Number.isSafeInteger(commitment.estimatedCost) ||
      commitment.estimatedCost < 0
    ) {
      throw new ValidationServiceError(`fixedCommitments[${index}] is invalid`);
    }
  }
}

export function validateActivityCompletion({
  activityId,
  expectedVersion,
  actualCost,
  completedDate,
  completedTime,
}) {
  requireIdentifier(activityId, "activityId");
  validateExpectedVersion(expectedVersion);
  if (!Number.isSafeInteger(actualCost) || actualCost < 0) {
    throw new ValidationServiceError("actualCost must be a non-negative safe integer");
  }
  if (!isValidDate(completedDate) || !isValidTime(completedTime)) {
    throw new ValidationServiceError("completedDate and completedTime must be valid");
  }
}

export function validateDisruptionInput(disruption) {
  requireRecord(disruption, "disruption");
  if (
    !DISRUPTION_TYPES.has(disruption.type) ||
    !DISRUPTION_SOURCES.has(disruption.source)
  ) {
    throw new ValidationServiceError("disruption type or source is unsupported");
  }
  for (const field of ["affectedActivityIds", "affectedAttractionIds"]) {
    if (
      !Array.isArray(disruption[field]) ||
      disruption[field].some((value) => typeof value !== "string" || value.trim().length === 0)
    ) {
      throw new ValidationServiceError(`${field} must be an array of non-empty strings`);
    }
  }
  if (disruption.date != null && !isValidDate(disruption.date)) {
    throw new ValidationServiceError("disruption.date must be null or a valid date");
  }
  for (const field of ["startTime", "endTime"]) {
    if (disruption[field] != null && !isValidTime(disruption[field])) {
      throw new ValidationServiceError(`disruption.${field} must be null or HH:mm`);
    }
  }
  if (
    disruption.startTime != null &&
    disruption.endTime != null &&
    timeToMinutes(disruption.startTime) >= timeToMinutes(disruption.endTime)
  ) {
    throw new ValidationServiceError("disruption interval must start before it ends");
  }
  requireRecord(disruption.details, "disruption.details");

  const { details } = disruption;
  if (
    disruption.type === "weather" &&
    !WEATHER_CONDITIONS.has(details.weatherCondition)
  ) {
    throw new ValidationServiceError("weather disruptions require a supported weatherCondition");
  }
  if (
    disruption.type === "crowd" &&
    !CROWD_LEVELS.has(details.crowdLevel)
  ) {
    throw new ValidationServiceError("crowd disruptions require a supported crowdLevel");
  }
  if (
    disruption.type === "unexpected_expense" &&
    (!Number.isSafeInteger(details.amount) ||
      details.amount < 0 ||
      typeof details.reason !== "string" ||
      details.reason.trim().length === 0)
  ) {
    throw new ValidationServiceError("unexpected expenses require a non-negative amount and reason");
  }
  if (
    disruption.type === "attraction_unavailable" &&
    (details.isAvailable !== false ||
      typeof details.reason !== "string" ||
      details.reason.trim().length === 0)
  ) {
    throw new ValidationServiceError("attraction_unavailable requires isAvailable false and a reason");
  }
  if (
    disruption.type === "accessibility" &&
    (details.wheelchairAccessible == null &&
      details.lowWalkingRequired == null)
  ) {
    throw new ValidationServiceError("accessibility disruptions require at least one accessibility value");
  }

  return disruption;
}

export function validateProposalIdentifiers(proposalId, expectedVersion) {
  requireIdentifier(proposalId, "proposalId");
  validateExpectedVersion(expectedVersion);
}
