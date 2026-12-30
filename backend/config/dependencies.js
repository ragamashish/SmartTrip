import { access, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createTripService } from "../services/tripService.js";
import { DependencyUnavailableServiceError } from "../services/serviceErrors.js";

const HYDERABAD_LOCATION = Object.freeze({
  latitude: 17.385,
  longitude: 78.4867,
});

const MODULES = {
  attractions: "../data/attractions.json",
  weather: "../services/weatherService.js",
  travel: "../services/travelService.js",
  crowd: "../services/crowdService.js",
  baseline: "../algorithms/baseline.js",
  scenarios: "../data/scenarios.json",
  evaluation: "../services/evaluationService.js",
};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function loadOptionalModule(relativePath) {
  const filePath = fileURLToPath(new URL(relativePath, import.meta.url));
  if (!(await exists(filePath))) {
    return { value: null, path: filePath };
  }
  return {
    value: await import(pathToFileURL(filePath).href),
    path: filePath,
  };
}

async function loadOptionalJson(relativePath) {
  const filePath = fileURLToPath(new URL(relativePath, import.meta.url));
  if (!(await exists(filePath))) {
    return { value: null, path: filePath };
  }
  const contents = await readFile(filePath, "utf8");
  return { value: JSON.parse(contents), path: filePath };
}

function missingDependencyError(dependency, operation) {
  return new DependencyUnavailableServiceError(
    "A required production dependency is not configured",
    { dependency, operation }
  );
}

export async function createProductionDependencies({ logger = console } = {}) {
  const [attractions, weather, travel, crowd, baseline, scenarios, evaluation] =
    await Promise.all([
      loadOptionalJson(MODULES.attractions),
      loadOptionalModule(MODULES.weather),
      loadOptionalModule(MODULES.travel),
      loadOptionalModule(MODULES.crowd),
      loadOptionalModule(MODULES.baseline),
      loadOptionalJson(MODULES.scenarios),
      loadOptionalModule(MODULES.evaluation),
    ]);

  const expectedProviders = [
    ["attraction dataset", attractions, Array.isArray(attractions.value)],
    ["weather service", weather, typeof weather.value?.getWeatherForecast === "function"],
    [
      "travel service",
      travel,
      typeof travel.value?.getTravelEstimate === "function" &&
        typeof travel.value?.buildTravelMatrix === "function",
    ],
    ["crowd service", crowd, typeof crowd.value?.getCrowdEstimates === "function"],
    [
      "popularity baseline",
      baseline,
      typeof baseline.value?.generateBaselineItinerary === "function" &&
        typeof baseline.value?.recoverBaselineItinerary === "function",
    ],
    ["evaluation scenario dataset", scenarios, Array.isArray(scenarios.value)],
    ["evaluation service", evaluation, typeof evaluation.value?.runEvaluation === "function"],
  ];
  const missing = expectedProviders
    .filter(([, , available]) => !available)
    .map(([dependency, result]) => ({ dependency, path: result.path }));

  function getAttractions(operation) {
    if (!Array.isArray(attractions.value)) {
      throw missingDependencyError("attraction dataset", operation);
    }
    return attractions.value;
  }

  function getScenarios(operation) {
    if (!Array.isArray(scenarios.value)) {
      throw missingDependencyError("evaluation scenario dataset", operation);
    }
    return scenarios.value;
  }

  async function getWeatherForecast(input) {
    const provider = weather.value?.getWeatherForecast;
    if (typeof provider !== "function") {
      return {
        city: "Hyderabad",
        timezone: "Asia/Kolkata",
        source: "unavailable",
        forecast: [],
        warnings: ["Weather service is not configured"],
      };
    }
    try {
      const result = await provider(input);
      if (
        !result ||
        typeof result !== "object" ||
        (result.source !== "open_meteo" && result.source !== "unavailable") ||
        !Array.isArray(result.forecast) ||
        !Array.isArray(result.warnings)
      ) {
        throw new TypeError("Weather provider returned an invalid response");
      }
      return result;
    } catch (error) {
      logger.error?.("Weather provider failed", {
        name: error?.name ?? "Error",
      });
      return {
        city: "Hyderabad",
        timezone: "Asia/Kolkata",
        source: "unavailable",
        forecast: [],
        warnings: ["Weather service is temporarily unavailable"],
      };
    }
  }

  async function buildPlanningContext(target, operation = {}) {
    const trip = target?.preferences ? target : null;
    const preferences = trip?.preferences ?? target;
    if (!preferences || typeof preferences !== "object") {
      throw new TypeError("Traveler preferences are required for planning context");
    }
    const availableAttractions = getAttractions(operation.type ?? "planning");
    const weatherResult = await getWeatherForecast({
      startDate: preferences.startDate,
      numberOfDays: preferences.numberOfDays,
      location: preferences.startLocation ?? HYDERABAD_LOCATION,
    });
    const activeDisruptions = (trip?.disruptions ?? []).filter(
      (item) => item.status === "active"
    );
    const crowdProvider = crowd.value?.getCrowdEstimates;
    if (typeof crowdProvider !== "function") {
      throw missingDependencyError("crowd service", operation.type ?? "planning");
    }
    const travelProvider = travel.value?.buildTravelMatrix;
    if (typeof travelProvider !== "function") {
      throw missingDependencyError("travel service", operation.type ?? "planning");
    }

    const locations = [
      {
        locationId: "START",
        ...(preferences.startLocation ?? HYDERABAD_LOCATION),
      },
      ...availableAttractions.map((attraction) => ({
        locationId: attraction.attractionId,
        ...attraction.location,
      })),
      ...(preferences.fixedCommitments ?? []).map((commitment) => ({
        locationId: commitment.commitmentId,
        ...commitment.location,
      })),
    ];
    const [crowdEstimates, travelMatrix] = await Promise.all([
      crowdProvider({
        attractions: availableAttractions,
        startDate: preferences.startDate,
        numberOfDays: preferences.numberOfDays,
        activeDisruptions,
      }),
      travelProvider({ locations }),
    ]);
    if (!Array.isArray(crowdEstimates) || !travelMatrix || typeof travelMatrix !== "object") {
      throw new TypeError("Planning providers returned incomplete context");
    }
    return {
      attractions: availableAttractions,
      weatherForecast: weatherResult.forecast,
      crowdEstimates,
      travelMatrix,
      activeDisruptions,
      currentTrip: trip,
    };
  }

  const tripService = createTripService({ buildPlanningContext });

  async function listAttractions() {
    return getAttractions("list attractions");
  }

  async function listScenarios() {
    const result = getScenarios("list evaluation scenarios");
    if (result.some((scenario) =>
      !scenario ||
      typeof scenario.scenarioId !== "string" ||
      scenario.scenarioId.trim().length === 0
    )) {
      throw new TypeError("Evaluation scenario dataset contains an invalid scenario");
    }
    return result;
  }

  async function runEvaluation(scenarioIds) {
    const availableScenarios = getScenarios("run evaluation");
    const evaluationService = evaluation.value?.runEvaluation;
    const proposedAlgorithms = {
      generateItinerary: (await import("../algorithms/generator.js")).generateItinerary,
      recoverItinerary: (await import("../algorithms/recovery.js")).recoverItinerary,
    };
    const baselineAlgorithms = {
      generateBaselineItinerary: baseline.value?.generateBaselineItinerary,
      recoverBaselineItinerary: baseline.value?.recoverBaselineItinerary,
    };
    if (
      typeof evaluationService !== "function" ||
      typeof baselineAlgorithms.generateBaselineItinerary !== "function" ||
      typeof baselineAlgorithms.recoverBaselineItinerary !== "function"
    ) {
      throw missingDependencyError("evaluation service or popularity baseline", "run evaluation");
    }
    return evaluationService({
      scenarioIds,
      scenarios: availableScenarios,
      contextProvider: async (scenario) => buildPlanningContext(
        scenario.preferences,
        { type: "evaluation", scenarioId: scenario.scenarioId }
      ),
      proposedAlgorithms,
      baselineAlgorithms,
    });
  }

  return {
    tripService,
    listAttractions,
    getWeatherForecast,
    listScenarios,
    runEvaluation,
    getDependencyStatus: () => ({
      available: missing.length === 0,
      missing: missing.map(({ dependency, path }) => ({ dependency, path })),
    }),
  };
}
