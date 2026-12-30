import mongoose from "mongoose";

const { Schema } = mongoose;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const CATEGORY_VALUES = [
  "heritage",
  "culture",
  "museum",
  "nature",
  "shopping",
  "entertainment",
  "religious",
  "food",
];
const WEATHER_VALUES = [
  "clear",
  "cloudy",
  "rain",
  "heavy_rain",
  "thunderstorm",
  "extreme_heat",
  "unknown",
];
const CROWD_VALUES = ["low", "medium", "high"];
const DISRUPTION_TYPES = [
  "weather",
  "crowd",
  "unexpected_expense",
  "attraction_unavailable",
  "accessibility",
];
const HISTORY_EVENT_TYPES = [
  "trip_generated",
  "activity_completed",
  "expense_recorded",
  "disruption_applied",
  "disruption_resolved",
  "recovery_proposed",
  "recovery_accepted",
  "recovery_rejected",
  "recovery_failed",
  "trip_completed",
];

function validDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

const locationSchema = new Schema({
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
}, { _id: false, id: false, strict: true });

const accessibilityRequirementsSchema = new Schema({
  wheelchairAccessible: { type: Boolean, required: true },
  lowWalkingRequired: { type: Boolean, required: true },
}, { _id: false, id: false, strict: true });

const commitmentSchema = new Schema({
  commitmentId: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  attractionId: { type: String, default: null },
  date: { type: String, required: true, validate: validDate },
  startTime: { type: String, required: true, match: TIME_PATTERN },
  endTime: { type: String, required: true, match: TIME_PATTERN },
  location: { type: locationSchema, required: true },
  estimatedCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
}, { _id: false, id: false, strict: true });

const preferencesSchema = new Schema({
  city: { type: String, required: true, enum: ["Hyderabad"] },
  startDate: { type: String, required: true, validate: validDate },
  numberOfDays: { type: Number, required: true, enum: [2, 3] },
  totalBudget: { type: Number, required: true, min: 1, validate: Number.isInteger },
  interests: {
    type: [{ type: String, enum: CATEGORY_VALUES }],
    required: true,
    default: undefined,
  },
  dailyStartTime: { type: String, required: true, match: TIME_PATTERN },
  dailyEndTime: { type: String, required: true, match: TIME_PATTERN },
  startLocation: { type: locationSchema, required: true },
  accessibilityRequirements: {
    type: accessibilityRequirementsSchema,
    required: true,
  },
  crowdTolerance: { type: String, required: true, enum: CROWD_VALUES },
  crowdConstraintMandatory: { type: Boolean, required: true },
  weatherConstraintMandatory: { type: Boolean, required: true },
  fixedCommitments: {
    type: [commitmentSchema],
    required: true,
    default: [],
  },
}, { _id: false, id: false, strict: true });

const travelEstimateSchema = new Schema({
  durationMinutes: { type: Number, required: true, min: 0 },
  distanceKm: { type: Number, required: true, min: 0 },
  estimatedCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  source: { type: String, required: true, enum: ["osrm", "estimated"] },
}, { _id: false, id: false, strict: true });

const activitySchema = new Schema({
  activityId: { type: String, required: true, trim: true },
  type: { type: String, required: true, enum: ["attraction", "commitment"] },
  attractionId: { type: String, default: null },
  commitmentId: { type: String, default: null },
  name: { type: String, required: true, trim: true },
  location: { type: locationSchema, required: true },
  startTime: { type: String, required: true, match: TIME_PATTERN },
  endTime: { type: String, required: true, match: TIME_PATTERN },
  durationMinutes: { type: Number, required: true, min: 1, validate: Number.isInteger },
  estimatedCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  actualCost: {
    type: Number,
    default: null,
    min: 0,
    validate: (value) => value == null || Number.isInteger(value),
  },
  travelFromPrevious: { type: travelEstimateSchema, default: null },
  status: {
    type: String,
    required: true,
    enum: ["upcoming", "completed", "disrupted", "cancelled"],
  },
  isFixed: { type: Boolean, required: true },
  crowdLevel: { type: String, enum: CROWD_VALUES, default: null },
  crowdSource: { type: String, enum: ["simulated", "unavailable"], default: null },
  weatherCondition: { type: String, enum: WEATHER_VALUES, default: null },
  weatherSource: {
    type: String,
    enum: ["forecast", "simulated", "unavailable"],
    default: "unavailable",
  },
  completedAt: { type: Date, default: null },
}, { _id: false, id: false, strict: true });

activitySchema.pre("validate", function validateActivity() {
  if (this.startTime && this.endTime && this.startTime >= this.endTime) {
    this.invalidate("endTime", "endTime must be later than startTime");
  }
  if (
    this.startTime &&
    this.endTime &&
    this.durationMinutes != null &&
    this.startTime.match(TIME_PATTERN) &&
    this.endTime.match(TIME_PATTERN)
  ) {
    const toMinutes = (time) => {
      const [hours, minutes] = time.split(":").map(Number);
      return hours * 60 + minutes;
    };
    if (toMinutes(this.endTime) - toMinutes(this.startTime) !== this.durationMinutes) {
      this.invalidate("durationMinutes", "durationMinutes must match the scheduled interval");
    }
  }
  if (this.type === "attraction" && !this.attractionId) {
    this.invalidate("attractionId", "attraction activities require attractionId");
  }
  if (this.type === "commitment" && !this.commitmentId) {
    this.invalidate("commitmentId", "commitment activities require commitmentId");
  }
  if (this.status === "completed" && this.actualCost == null) {
    this.invalidate("actualCost", "completed activities require actualCost");
  }
});

const itineraryDaySchema = new Schema({
  dayNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  date: { type: String, required: true, validate: validDate },
  activities: { type: [activitySchema], required: true, default: [] },
  estimatedActivityCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  estimatedTravelCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  totalEstimatedCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  totalTravelMinutes: { type: Number, required: true, min: 0 },
  totalActivityMinutes: { type: Number, required: true, min: 0 },
}, { _id: false, id: false, strict: true });

const budgetSchema = new Schema({
  totalBudget: { type: Number, required: true, min: 1, validate: Number.isInteger },
  actualSpent: { type: Number, required: true, min: 0, validate: Number.isInteger },
  remainingBudget: { type: Number, required: true, validate: Number.isInteger },
  estimatedRemainingCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  projectedTotalCost: { type: Number, required: true, min: 0, validate: Number.isInteger },
  budgetBuffer: { type: Number, required: true, validate: Number.isInteger },
}, { _id: false, id: false, strict: true });

const progressSchema = new Schema({
  currentDayNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  currentDate: { type: String, required: true, validate: validDate },
  currentTime: { type: String, required: true, match: TIME_PATTERN },
  currentLocation: { type: locationSchema, required: true },
}, { _id: false, id: false, strict: true });

const disruptionDetailsSchema = new Schema({
  weatherCondition: { type: String, enum: WEATHER_VALUES, default: null },
  crowdLevel: { type: String, enum: CROWD_VALUES, default: null },
  amount: { type: Number, min: 0, validate: Number.isInteger, default: null },
  isAvailable: { type: Boolean, default: null },
  wheelchairAccessible: { type: Boolean, default: null },
  lowWalkingRequired: { type: Boolean, default: null },
  reason: { type: String, default: null },
}, { _id: false, id: false, strict: true });

const disruptionSchema = new Schema({
  disruptionId: { type: String, required: true, trim: true },
  type: { type: String, required: true, enum: DISRUPTION_TYPES },
  source: {
    type: String,
    required: true,
    enum: ["forecast", "simulated", "user_reported"],
  },
  affectedActivityIds: { type: [String], required: true, default: [] },
  affectedAttractionIds: { type: [String], required: true, default: [] },
  date: { type: String, default: null, validate: (value) => value == null || validDate(value) },
  startTime: { type: String, default: null, match: TIME_PATTERN },
  endTime: { type: String, default: null, match: TIME_PATTERN },
  details: { type: disruptionDetailsSchema, required: true },
  status: { type: String, required: true, enum: ["active", "resolved", "expired"] },
  createdAt: { type: Date, required: true },
}, { _id: false, id: false, strict: true });

const violationSchema = new Schema({
  code: {
    type: String,
    required: true,
    enum: [
      "BUDGET_EXCEEDED",
      "ACCESSIBILITY_MISMATCH",
      "ACCESSIBILITY_UNVERIFIED",
      "OUTSIDE_OPENING_HOURS",
      "OUTSIDE_DAILY_TIME_LIMIT",
      "ACTIVITY_OVERLAP",
      "INSUFFICIENT_TRAVEL_TIME",
      "ATTRACTION_UNAVAILABLE",
      "WEATHER_UNSUITABLE",
      "WEATHER_DATA_UNAVAILABLE",
      "CROWD_LIMIT_EXCEEDED",
      "FIXED_COMMITMENT_CONFLICT",
      "COMPLETED_ACTIVITY_MODIFIED",
      "DUPLICATE_ATTRACTION",
    ],
  },
  constraintType: { type: String, required: true, enum: ["hard", "soft"] },
  message: { type: String, required: true },
  activityIds: { type: [String], required: true, default: [] },
  dayNumbers: { type: [Number], required: true, default: [] },
}, { _id: false, id: false, strict: true });

const validationSchema = new Schema({
  isFeasible: { type: Boolean, required: true },
  applicableHardConstraints: { type: Number, required: true, min: 0, validate: Number.isInteger },
  satisfiedHardConstraints: { type: Number, required: true, min: 0, validate: Number.isInteger },
  hardViolationCount: { type: Number, required: true, min: 0, validate: Number.isInteger },
  constraintSatisfactionRate: { type: Number, default: null, min: 0, max: 100 },
  violations: { type: [violationSchema], required: true, default: [] },
  warnings: { type: [violationSchema], required: true, default: [] },
}, { _id: false, id: false, strict: true });

const recoveryChangeSchema = new Schema({
  changeType: {
    type: String,
    required: true,
    enum: ["replaced", "rescheduled", "moved", "removed", "added"],
  },
  oldActivityId: { type: String, default: null },
  newActivityId: { type: String, default: null },
  oldDayNumber: { type: Number, default: null, min: 1 },
  newDayNumber: { type: Number, default: null, min: 1 },
  oldStartTime: { type: String, default: null, match: TIME_PATTERN },
  newStartTime: { type: String, default: null, match: TIME_PATTERN },
  reason: { type: String, required: true },
}, { _id: false, id: false, strict: true });

const recoveryProposalSchema = new Schema({
  proposalId: { type: String, required: true, trim: true },
  tripId: { type: String, required: true, trim: true },
  baseVersion: { type: Number, required: true, min: 1, validate: Number.isInteger },
  disruptionId: { type: String, default: null },
  recoveryLevel: { type: String, required: true, enum: ["local", "same_day", "cross_day", "none"] },
  status: {
    type: String,
    required: true,
    enum: ["pending", "accepted", "rejected", "superseded", "no_feasible_recovery"],
  },
  isFeasible: { type: Boolean, required: true },
  proposedItinerary: { type: [itineraryDaySchema], required: true, default: [] },
  proposedBudget: { type: budgetSchema, default: null },
  validation: { type: validationSchema, required: true },
  changes: { type: [recoveryChangeSchema], required: true, default: [] },
  preservationRate: { type: Number, default: null, min: 0, max: 100 },
  replanningTimeMs: { type: Number, required: true, min: 0 },
  attemptedLevels: {
    type: [{ type: String, enum: ["local", "same_day", "cross_day"] }],
    required: true,
    default: [],
  },
  searchLimitReached: { type: Boolean, required: true },
  explanation: { type: String, required: true },
  createdAt: { type: Date, required: true },
  decidedAt: { type: Date, default: null },
}, { _id: false, id: false, strict: true });

const historySchema = new Schema({
  eventId: { type: String, required: true, trim: true },
  eventType: { type: String, required: true, enum: HISTORY_EVENT_TYPES },
  previousVersion: {
    type: Number,
    default: null,
    validate: (value) => value == null || (Number.isInteger(value) && value >= 1),
  },
  newVersion: { type: Number, required: true, min: 1, validate: Number.isInteger },
  referenceId: { type: String, default: null },
  details: { type: Schema.Types.Mixed, required: true, default: {} },
  createdAt: { type: Date, required: true },
}, { _id: false, id: false, strict: true });

const tripSchema = new Schema({
  tripId: { type: String, required: true, unique: true, trim: true, index: true },
  version: { type: Number, required: true, min: 1, validate: Number.isInteger, default: 1 },
  status: {
    type: String,
    required: true,
    enum: ["feasible", "disrupted", "recovery_pending", "no_feasible_recovery", "completed"],
  },
  preferences: { type: preferencesSchema, required: true },
  itinerary: { type: [itineraryDaySchema], required: true },
  budget: { type: budgetSchema, required: true },
  progress: { type: progressSchema, required: true },
  disruptions: { type: [disruptionSchema], required: true, default: [] },
  recoveryProposals: { type: [recoveryProposalSchema], required: true, default: [] },
  history: { type: [historySchema], required: true, default: [] },
  validation: { type: validationSchema, required: true },
}, {
  collection: "trips",
  timestamps: true,
  versionKey: false,
  strict: true,
  minimize: false,
  toJSON: {
    transform(_document, result) {
      delete result._id;
      delete result.__v;
      return result;
    },
  },
  toObject: {
    transform(_document, result) {
      delete result._id;
      delete result.__v;
      return result;
    },
  },
});

tripSchema.pre("validate", function validateTripState() {
  if (this.preferences && this.budget &&
      this.preferences.totalBudget !== this.budget.totalBudget) {
    this.invalidate("budget.totalBudget", "budget.totalBudget must match preferences.totalBudget");
  }
  if (this.budget) {
    if (this.budget.remainingBudget !== this.budget.totalBudget - this.budget.actualSpent) {
      this.invalidate("budget.remainingBudget", "remainingBudget does not match actual spending");
    }
    if (
      this.budget.projectedTotalCost !==
      this.budget.actualSpent + this.budget.estimatedRemainingCost
    ) {
      this.invalidate("budget.projectedTotalCost", "projectedTotalCost is inconsistent");
    }
    if (this.budget.budgetBuffer !== this.budget.totalBudget - this.budget.projectedTotalCost) {
      this.invalidate("budget.budgetBuffer", "budgetBuffer is inconsistent");
    }
  }
  const activityIds = new Set();
  for (const day of this.itinerary ?? []) {
    for (const activity of day.activities ?? []) {
      if (activityIds.has(activity.activityId)) {
        this.invalidate("itinerary", `duplicate activityId ${activity.activityId}`);
      }
      activityIds.add(activity.activityId);
    }
  }
});

export const Trip = mongoose.models.Trip ?? mongoose.model("Trip", tripSchema);
export default Trip;
