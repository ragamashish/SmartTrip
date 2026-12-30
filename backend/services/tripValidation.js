import {
  getConsecutiveDates,
  isValidDate,
  isValidTime,
  timeToMinutes,
} from "../utils/dateTimeUtils.js";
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

function requireOnlyKeys(value, allowed, name) {
  const unexpected = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unexpected.length > 0) {
    throw new ValidationServiceError(`${name} contains unsupported fields`, {
      fields: unexpected,
    });
  }
}

function requireKeys(value, required, name) {
  const missing = required.filter((key) => !Object.hasOwn(value, key));
  if (missing.length > 0) {
    throw new ValidationServiceError(`${name} is missing required fields`, {
      fields: missing,
    });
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
  requireOnlyKeys(
    preferences,
    [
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
    ],
    "preferences"
  );
  requireKeys(
    preferences,
    [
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
    ],
    "preferences"
  );
  const validLocation = (location) =>
    isRecord(location) &&
    Object.keys(location).every((key) => key === "latitude" || key === "longitude") &&
    Object.hasOwn(location, "latitude") &&
    Object.hasOwn(location, "longitude") &&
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
    Object.keys(preferences.accessibilityRequirements).some(
      (key) => !["wheelchairAccessible", "lowWalkingRequired"].includes(key)
    ) ||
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

  const tripDates = new Set(
    getConsecutiveDates(preferences.startDate, preferences.numberOfDays)
  );
  const commitmentIds = new Set();
  for (const [index, commitment] of preferences.fixedCommitments.entries()) {
    requireRecord(commitment, `fixedCommitments[${index}]`);
    requireOnlyKeys(
      commitment,
      [
        "commitmentId",
        "title",
        "attractionId",
        "date",
        "startTime",
        "endTime",
        "location",
        "estimatedCost",
      ],
      `fixedCommitments[${index}]`
    );
    requireKeys(
      commitment,
      [
        "commitmentId",
        "title",
        "attractionId",
        "date",
        "startTime",
        "endTime",
        "location",
        "estimatedCost",
      ],
      `fixedCommitments[${index}]`
    );
    if (
      typeof commitment.commitmentId !== "string" ||
      commitment.commitmentId.trim().length === 0 ||
      commitmentIds.has(commitment.commitmentId) ||
      typeof commitment.title !== "string" ||
      commitment.title.trim().length === 0 ||
      (commitment.attractionId !== null &&
        (typeof commitment.attractionId !== "string" ||
          commitment.attractionId.trim().length === 0)) ||
      !isValidDate(commitment.date) ||
      !tripDates.has(commitment.date) ||
      !isValidTime(commitment.startTime) ||
      !isValidTime(commitment.endTime) ||
      timeToMinutes(commitment.startTime) >= timeToMinutes(commitment.endTime) ||
      !validLocation(commitment.location) ||
      !Number.isSafeInteger(commitment.estimatedCost) ||
      commitment.estimatedCost < 0
    ) {
      throw new ValidationServiceError(`fixedCommitments[${index}] is invalid`);
    }
    commitmentIds.add(commitment.commitmentId);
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
  requireOnlyKeys(
    disruption,
    [
      "type",
      "source",
      "affectedActivityIds",
      "affectedAttractionIds",
      "date",
      "startTime",
      "endTime",
      "details",
    ],
    "disruption"
  );
  requireKeys(
    disruption,
    [
      "type",
      "source",
      "affectedActivityIds",
      "affectedAttractionIds",
      "date",
      "startTime",
      "endTime",
      "details",
    ],
    "disruption"
  );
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
  if (disruption.date !== null && !isValidDate(disruption.date)) {
    throw new ValidationServiceError("disruption.date must be null or a valid date");
  }
  for (const field of ["startTime", "endTime"]) {
    if (disruption[field] !== null && !isValidTime(disruption[field])) {
      throw new ValidationServiceError(`disruption.${field} must be null or HH:mm`);
    }
  }
  if (
    (disruption.startTime === null) !== (disruption.endTime === null) ||
    (disruption.date === null &&
      (disruption.startTime !== null || disruption.endTime !== null))
  ) {
    throw new ValidationServiceError(
      "disruption date and time interval must be complete or null"
    );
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
  const detailFields = {
    weather: ["weatherCondition"],
    crowd: ["crowdLevel"],
    unexpected_expense: ["amount", "reason"],
    attraction_unavailable: ["isAvailable", "reason"],
    accessibility: [
      "wheelchairAccessible",
      "lowWalkingRequired",
      "reason",
    ],
  }[disruption.type];
  requireOnlyKeys(details, detailFields, "disruption.details");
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
    (
      (details.wheelchairAccessible !== null &&
        typeof details.wheelchairAccessible !== "boolean") ||
      (details.lowWalkingRequired !== null &&
        typeof details.lowWalkingRequired !== "boolean") ||
      (details.wheelchairAccessible == null &&
        details.lowWalkingRequired == null)
    )
  ) {
    throw new ValidationServiceError(
      "accessibility disruptions require boolean or null accessibility values and at least one boolean"
    );
  }
  if (
    disruption.type === "accessibility" &&
    details.reason != null &&
    (typeof details.reason !== "string" || details.reason.trim().length === 0)
  ) {
    throw new ValidationServiceError("accessibility reason must be null or a non-empty string");
  }

  return disruption;
}

export function validateProposalIdentifiers(proposalId, expectedVersion) {
  requireIdentifier(proposalId, "proposalId");
  validateExpectedVersion(expectedVersion);
}
