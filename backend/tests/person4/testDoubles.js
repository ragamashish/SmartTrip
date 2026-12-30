import { calculateBudget } from "../../utils/budgetUtils.js";

export const TEST_FIXTURE_LABEL = "Person 4 database-independent fixture; not production data";

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const TEST_ATTRACTIONS = [
  ["HYD001", "Test Heritage Hall", ["heritage"], "outdoor"],
  ["HYD002", "Test Indoor Museum", ["museum"], "indoor"],
  ["HYD003", "Test Culture Center", ["culture"], "mixed"],
  ["HYD004", "Test Garden", ["nature"], "outdoor"],
];

export function createTestPreferences(overrides = {}) {
  return {
    city: "Hyderabad",
    startDate: "2099-01-10",
    numberOfDays: 2,
    totalBudget: 10000,
    interests: ["heritage", "museum"],
    dailyStartTime: "09:00",
    dailyEndTime: "18:00",
    startLocation: { latitude: 17.385, longitude: 78.4867 },
    accessibilityRequirements: {
      wheelchairAccessible: false,
      lowWalkingRequired: false,
    },
    crowdTolerance: "medium",
    crowdConstraintMandatory: false,
    weatherConstraintMandatory: true,
    fixedCommitments: [],
    ...overrides,
  };
}

export function createTestPlanningContext(trip = null) {
  const attractions = TEST_ATTRACTIONS.map(([attractionId, name, categories, environment], index) => ({
    attractionId,
    name,
    city: "Hyderabad",
    description: TEST_FIXTURE_LABEL,
    categories,
    location: {
      latitude: 17.36 + index * 0.01,
      longitude: 78.47 + index * 0.01,
    },
    estimatedCost: 100 + index * 10,
    durationMinutes: 60,
    openingHours: Object.fromEntries(
      WEEKDAYS.map((weekday) => [weekday, [["09:00", "18:00"]]])
    ),
    environment,
    accessibility: {
      wheelchairAccessible: true,
      lowWalkingRequired: true,
    },
    weatherSuitability: ["clear", "cloudy", "rain", "heavy_rain"],
    popularityScore: 80 - index,
    baseCrowdLevel: "medium",
    isAvailable: true,
    dataSource: "test_fixture_only",
    lastVerifiedAt: null,
  }));
  const locationIds = ["START", ...attractions.map((item) => item.attractionId)];
  const travelMatrix = Object.fromEntries(
    locationIds.map((from) => [
      from,
      Object.fromEntries(
        locationIds
          .filter((to) => to !== from)
          .map((to) => [
            to,
            {
              durationMinutes: 15,
              distanceKm: 3,
              estimatedCost: 25,
              source: "estimated",
            },
          ])
      ),
    ])
  );
  const dates = ["2099-01-10", "2099-01-11", "2099-01-12"];
  return {
    attractions,
    weatherForecast: dates.map((date) => ({
      date,
      startTime: "09:00",
      endTime: "18:00",
      condition: "clear",
      temperatureCelsius: 25,
      precipitationProbability: 0,
      source: "open_meteo",
      fetchedAt: "2098-12-01T00:00:00Z",
    })),
    crowdEstimates: attractions.flatMap((attraction) =>
      dates.map((date) => ({
        attractionId: attraction.attractionId,
        date,
        startTime: "09:00",
        endTime: "18:00",
        crowdLevel: "medium",
        source: "simulated",
      }))
    ),
    travelMatrix,
    activeDisruptions: (trip?.disruptions ?? []).filter((item) => item.status === "active"),
    currentTrip: trip,
  };
}

function isMatchingElement(list, expected) {
  if (!Array.isArray(list)) {
    return false;
  }
  return list.some((item) =>
    Object.entries(expected).every(([key, value]) => {
      if (value && typeof value === "object" && "$nin" in value) {
        return !value.$nin.includes(item[key]);
      }
      return item[key] === value;
    })
  );
}

function matchesFilter(trip, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$and") {
      return expected.every((condition) => matchesFilter(trip, condition));
    }
    if (key === "$nor") {
      return expected.every((condition) => !matchesFilter(trip, condition));
    }
    if (key === "recoveryProposals" && expected?.$elemMatch) {
      return isMatchingElement(trip.recoveryProposals, expected.$elemMatch);
    }
    if (key === "itinerary" && expected?.$elemMatch) {
      return trip.itinerary.some((day) =>
        isMatchingElement(day.activities, expected.$elemMatch.activities.$elemMatch)
      );
    }
    if (expected && typeof expected === "object" && "$elemMatch" in expected) {
      return false;
    }
    return trip[key] === expected;
  });
}

export class InMemoryTripRepository {
  constructor() {
    this.trips = new Map();
  }

  async create(trip) {
    if (this.trips.has(trip.tripId)) {
      const error = new Error("Duplicate test trip ID");
      error.code = 11000;
      throw error;
    }
    const stored = structuredClone({
      ...trip,
      _id: "test-internal-id",
      __v: 0,
      createdAt: new Date("2099-01-01T00:00:00Z"),
      updatedAt: new Date("2099-01-01T00:00:00Z"),
    });
    this.trips.set(trip.tripId, stored);
    return structuredClone(stored);
  }

  async findByTripId(tripId) {
    const trip = this.trips.get(tripId);
    return trip ? structuredClone(trip) : null;
  }

  async updateConditionally({
    tripId,
    expectedVersion,
    filter = {},
    set = {},
    historyEvent = null,
    incrementVersion = false,
  }) {
    const trip = this.trips.get(tripId);
    if (
      !trip ||
      trip.version !== expectedVersion ||
      !matchesFilter(trip, filter)
    ) {
      return null;
    }
    Object.assign(trip, structuredClone(set));
    if (historyEvent) {
      trip.history.push(structuredClone(historyEvent));
    }
    if (incrementVersion) {
      trip.version += 1;
    }
    trip.updatedAt = new Date("2099-01-01T00:00:00Z");
    return structuredClone(trip);
  }
}

export function makeGeneratedResult(preferences, context) {
  const itinerary = [
    {
      dayNumber: 1,
      date: preferences.startDate,
      activities: [{
        activityId: "ACT-HYD001",
        type: "attraction",
        attractionId: "HYD001",
        commitmentId: null,
        name: "Test Heritage Hall",
        location: { ...context.attractions[0].location },
        startTime: "10:00",
        endTime: "11:00",
        durationMinutes: 60,
        estimatedCost: 100,
        actualCost: null,
        travelFromPrevious: {
          durationMinutes: 15,
          distanceKm: 3,
          estimatedCost: 25,
          source: "estimated",
        },
        status: "upcoming",
        isFixed: false,
        crowdLevel: "medium",
        crowdSource: "simulated",
        weatherCondition: "clear",
        weatherSource: "forecast",
        completedAt: null,
      }],
      estimatedActivityCost: 100,
      estimatedTravelCost: 25,
      totalEstimatedCost: 125,
      totalTravelMinutes: 15,
      totalActivityMinutes: 60,
    },
    {
      dayNumber: 2,
      date: "2099-01-11",
      activities: [{
        activityId: "ACT-HYD002",
        type: "attraction",
        attractionId: "HYD002",
        commitmentId: null,
        name: "Test Indoor Museum",
        location: { ...context.attractions[1].location },
        startTime: "10:00",
        endTime: "11:00",
        durationMinutes: 60,
        estimatedCost: 110,
        actualCost: null,
        travelFromPrevious: {
          durationMinutes: 15,
          distanceKm: 3,
          estimatedCost: 25,
          source: "estimated",
        },
        status: "upcoming",
        isFixed: false,
        crowdLevel: "medium",
        crowdSource: "simulated",
        weatherCondition: "clear",
        weatherSource: "forecast",
        completedAt: null,
      }],
      estimatedActivityCost: 110,
      estimatedTravelCost: 25,
      totalEstimatedCost: 135,
      totalTravelMinutes: 15,
      totalActivityMinutes: 60,
    },
  ];
  return {
    isFeasible: true,
    itinerary,
    budget: calculateBudget({
      totalBudget: preferences.totalBudget,
      actualSpent: 0,
      itinerary,
    }),
    validation: {
      isFeasible: true,
      applicableHardConstraints: 1,
      satisfiedHardConstraints: 1,
      hardViolationCount: 0,
      constraintSatisfactionRate: 100,
      violations: [],
      warnings: [],
    },
    searchLimitReached: false,
    explanation: "Labeled test-double itinerary",
  };
}

export function makeValidation(isFeasible, violations = []) {
  return {
    isFeasible,
    applicableHardConstraints: 1,
    satisfiedHardConstraints: isFeasible ? 1 : 0,
    hardViolationCount: isFeasible ? 0 : violations.length || 1,
    constraintSatisfactionRate: isFeasible ? 100 : 0,
    violations: isFeasible ? [] : violations,
    warnings: [],
  };
}

export function makeRecoveryResult(trip, isFeasible = true) {
  if (!isFeasible) {
    return {
      recoveryLevel: "none",
      isFeasible: false,
      proposedItinerary: [],
      proposedBudget: null,
      validation: makeValidation(false, [{
        code: "BUDGET_EXCEEDED",
        constraintType: "hard",
        message: "Labeled test-double conflict",
        activityIds: [],
        dayNumbers: [],
      }]),
      changes: [],
      preservationRate: null,
      replanningTimeMs: 1,
      attemptedLevels: ["local", "same_day", "cross_day"],
      searchLimitReached: false,
      explanation: "Labeled test-double recovery failure",
    };
  }
  const proposedItinerary = structuredClone(trip.itinerary);
  const firstActivity = proposedItinerary[0]?.activities.find(
    (activity) => activity.status === "upcoming" || activity.status === "disrupted"
  );
  if (firstActivity && !firstActivity.isFixed) {
    firstActivity.startTime = "10:15";
    firstActivity.endTime = "11:15";
  }
  return {
    recoveryLevel: "local",
    isFeasible: true,
    proposedItinerary,
    proposedBudget: calculateBudget({
      totalBudget: trip.preferences.totalBudget,
      actualSpent: trip.budget.actualSpent,
      itinerary: proposedItinerary,
    }),
    validation: makeValidation(true),
    changes: [],
    preservationRate: 100,
    replanningTimeMs: 1,
    attemptedLevels: ["local"],
    searchLimitReached: false,
    explanation: "Labeled test-double feasible proposal",
  };
}
