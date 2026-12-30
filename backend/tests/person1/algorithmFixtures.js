const DATES = ["2099-01-10", "2099-01-11", "2099-01-12"];
const OPEN_INTERVAL = [["09:00", "18:00"]];

export function createPreferences(overrides = {}) {
  return {
    city: "Hyderabad",
    startDate: DATES[0],
    numberOfDays: 2,
    totalBudget: 3000,
    interests: ["heritage"],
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

export function createAttractions(overrides = {}) {
  const attractions = [
    {
      attractionId: "HYD001",
      name: "Heritage Hall",
      city: "Hyderabad",
      description: "Deterministic heritage fixture",
      categories: ["heritage"],
      location: { latitude: 17.3616, longitude: 78.4747 },
      estimatedCost: 100,
      durationMinutes: 60,
      openingHours: Object.fromEntries(
        ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
          .map((weekday) => [weekday, OPEN_INTERVAL])
      ),
      environment: "mixed",
      accessibility: {
        wheelchairAccessible: true,
        lowWalkingRequired: true,
      },
      weatherSuitability: ["clear", "cloudy"],
      popularityScore: 80,
      baseCrowdLevel: "medium",
      isAvailable: true,
      dataSource: "deterministic_test_fixture",
      lastVerifiedAt: null,
    },
    {
      attractionId: "HYD002",
      name: "Science Museum",
      city: "Hyderabad",
      description: "Deterministic museum fixture",
      categories: ["museum"],
      location: { latitude: 17.385, longitude: 78.4867 },
      estimatedCost: 120,
      durationMinutes: 60,
      openingHours: Object.fromEntries(
        ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
          .map((weekday) => [weekday, OPEN_INTERVAL])
      ),
      environment: "indoor",
      accessibility: {
        wheelchairAccessible: true,
        lowWalkingRequired: true,
      },
      weatherSuitability: ["clear", "cloudy", "rain", "heavy_rain"],
      popularityScore: 70,
      baseCrowdLevel: "low",
      isAvailable: true,
      dataSource: "deterministic_test_fixture",
      lastVerifiedAt: null,
    },
    {
      attractionId: "HYD003",
      name: "Garden Park",
      city: "Hyderabad",
      description: "Deterministic nature fixture",
      categories: ["nature"],
      location: { latitude: 17.4, longitude: 78.5 },
      estimatedCost: 50,
      durationMinutes: 45,
      openingHours: Object.fromEntries(
        ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
          .map((weekday) => [weekday, OPEN_INTERVAL])
      ),
      environment: "outdoor",
      accessibility: {
        wheelchairAccessible: null,
        lowWalkingRequired: false,
      },
      weatherSuitability: ["clear"],
      popularityScore: 60,
      baseCrowdLevel: "medium",
      isAvailable: true,
      dataSource: "deterministic_test_fixture",
      lastVerifiedAt: null,
    },
  ];
  return attractions.map((attraction) => ({
    ...attraction,
    ...(overrides[attraction.attractionId] ?? {}),
  }));
}

export function createContext(overrides = {}) {
  const attractions = createAttractions();
  const locationIds = ["START", ...attractions.map((item) => item.attractionId), "FIX001"];
  const travelMatrix = {};
  for (const from of locationIds) {
    travelMatrix[from] = {};
    for (const to of locationIds) {
      if (from !== to) {
        travelMatrix[from][to] = {
          durationMinutes: from === "START" ? 15 : 12,
          distanceKm: from === "START" ? 3.2 : 2.4,
          estimatedCost: from === "START" ? 25 : 20,
          source: "estimated",
        };
      }
    }
  }

  const weatherForecast = DATES.map((date) => ({
    date,
    startTime: "09:00",
    endTime: "18:00",
    condition: "clear",
    temperatureCelsius: 28,
    precipitationProbability: 0,
    source: "open_meteo",
    fetchedAt: "2098-12-01T00:00:00Z",
  }));
  const crowdEstimates = attractions.flatMap((attraction) =>
    DATES.map((date) => ({
      attractionId: attraction.attractionId,
      date,
      startTime: "09:00",
      endTime: "18:00",
      crowdLevel: attraction.baseCrowdLevel,
      source: "simulated",
    }))
  );

  return {
    attractions,
    weatherForecast,
    crowdEstimates,
    travelMatrix,
    activeDisruptions: [],
    currentTrip: null,
    searchLimits: {},
    ...overrides,
  };
}

export function createActivity(attraction, overrides = {}) {
  return {
    activityId: `ACT-${attraction.attractionId}`,
    type: "attraction",
    attractionId: attraction.attractionId,
    commitmentId: null,
    name: attraction.name,
    location: { ...attraction.location },
    startTime: "10:00",
    endTime: "11:00",
    durationMinutes: 60,
    estimatedCost: attraction.estimatedCost,
    actualCost: null,
    travelFromPrevious: {
      durationMinutes: 15,
      distanceKm: 3.2,
      estimatedCost: 25,
      source: "estimated",
    },
    status: "upcoming",
    isFixed: false,
    crowdLevel: attraction.baseCrowdLevel,
    crowdSource: "simulated",
    weatherCondition: "clear",
    weatherSource: "forecast",
    completedAt: null,
    ...overrides,
  };
}

export function createDay(dayNumber, activities, date = DATES[dayNumber - 1]) {
  return {
    dayNumber,
    date,
    activities,
    estimatedActivityCost: activities.reduce(
      (total, activity) => total + activity.estimatedCost,
      0
    ),
    estimatedTravelCost: activities.reduce(
      (total, activity) => total + (activity.travelFromPrevious?.estimatedCost ?? 0),
      0
    ),
    totalEstimatedCost: activities.reduce(
      (total, activity) =>
        total +
        activity.estimatedCost +
        (activity.travelFromPrevious?.estimatedCost ?? 0),
      0
    ),
    totalTravelMinutes: activities.reduce(
      (total, activity) =>
        total + (activity.travelFromPrevious?.durationMinutes ?? 0),
      0
    ),
    totalActivityMinutes: activities.reduce(
      (total, activity) => total + activity.durationMinutes,
      0
    ),
  };
}

export function createValidItinerary(context = createContext()) {
  return [
    createDay(1, [createActivity(context.attractions[0])]),
    createDay(2, [
      createActivity(context.attractions[1], {
        activityId: "ACT-HYD002-D2",
      }),
    ]),
  ];
}
