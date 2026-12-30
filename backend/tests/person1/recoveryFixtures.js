import { calculateBudget } from "../../utils/budgetUtils.js";
import {
  createActivity,
  createContext,
  createDay,
  createPreferences,
  createValidItinerary,
} from "./algorithmFixtures.js";

export function createRecoveryTrip({
  context = createContext(),
  preferences = createPreferences(),
  itinerary = createValidItinerary(context),
  actualSpent = 0,
  disruptions = [],
  progress = true,
} = {}) {
  return {
    tripId: "TRIP-RECOVERY",
    version: 3,
    preferences,
    itinerary,
    budget: calculateBudget({
      totalBudget: preferences.totalBudget,
      actualSpent,
      itinerary,
    }),
    ...(progress
      ? {
          progress: {
            currentDayNumber: 1,
            currentDate: preferences.startDate,
            currentTime: preferences.dailyStartTime,
            currentLocation: { ...preferences.startLocation },
          },
        }
      : {}),
    disruptions,
  };
}

export function createDisruption(type, overrides = {}) {
  return {
    disruptionId: `DIS-${type.toUpperCase()}`,
    type,
    source: "user_reported",
    affectedActivityIds: [],
    affectedAttractionIds: ["HYD001"],
    date: "2099-01-10",
    startTime: "09:00",
    endTime: "18:00",
    details: {},
    status: "active",
    createdAt: "2099-01-09T12:00:00Z",
    ...overrides,
  };
}

export {
  createActivity,
  createContext,
  createDay,
  createPreferences,
  createValidItinerary,
};
