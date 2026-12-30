import { ValidationServiceError } from "../services/serviceErrors.js";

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
const ENVIRONMENTS = new Set(["indoor", "outdoor", "mixed"]);
const ALLOWED_QUERY_KEYS = new Set([
  "category",
  "environment",
  "wheelchairAccessible",
]);

export function createAttractionController({ listAttractions }) {
  return {
    list: async (request, response) => {
      for (const key of Object.keys(request.query)) {
        if (!ALLOWED_QUERY_KEYS.has(key)) {
          throw new ValidationServiceError(`Unsupported attraction filter: ${key}`);
        }
      }
      const { category, environment, wheelchairAccessible } = request.query;
      if (category !== undefined && !CATEGORIES.has(category)) {
        throw new ValidationServiceError("category is not supported");
      }
      if (environment !== undefined && !ENVIRONMENTS.has(environment)) {
        throw new ValidationServiceError("environment must be indoor, outdoor or mixed");
      }
      if (
        wheelchairAccessible !== undefined &&
        wheelchairAccessible !== "true" &&
        wheelchairAccessible !== "false"
      ) {
        throw new ValidationServiceError("wheelchairAccessible must be true or false");
      }

      const attractions = await listAttractions();
      if (!Array.isArray(attractions)) {
        throw new TypeError("Attraction provider did not return an array");
      }
      const filtered = attractions.filter((attraction) => {
        if (category && !attraction.categories?.includes(category)) {
          return false;
        }
        if (environment && attraction.environment !== environment) {
          return false;
        }
        if (
          wheelchairAccessible !== undefined &&
          attraction.accessibility?.wheelchairAccessible !==
            (wheelchairAccessible === "true")
        ) {
          return false;
        }
        return true;
      });
      return response.status(200).json({
        success: true,
        message: "Attractions retrieved",
        data: { attractions: filtered, count: filtered.length },
      });
    },
  };
}
