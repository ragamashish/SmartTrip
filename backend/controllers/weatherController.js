import { isValidDate } from "../utils/dateTimeUtils.js";
import { ValidationServiceError } from "../services/serviceErrors.js";

export function createWeatherController({ getWeatherForecast }) {
  return {
    get: async (request, response) => {
      const unknownParameters = Object.keys(request.query).filter(
        (key) => key !== "startDate" && key !== "numberOfDays"
      );
      if (unknownParameters.length > 0) {
        throw new ValidationServiceError("Weather request contains unsupported query parameters", {
          fields: unknownParameters,
        });
      }
      const { startDate, numberOfDays } = request.query;
      if (!isValidDate(startDate)) {
        throw new ValidationServiceError("startDate must be a valid YYYY-MM-DD date");
      }
      const days = Number(numberOfDays);
      if (
        typeof numberOfDays !== "string" ||
        !/^[1-9]\d*$/.test(numberOfDays) ||
        !Number.isSafeInteger(days)
      ) {
        throw new ValidationServiceError("numberOfDays must be a positive integer");
      }
      const result = await getWeatherForecast({
        startDate,
        numberOfDays: days,
        location: { latitude: 17.385, longitude: 78.4867 },
      });
      const source = result?.source === "open_meteo" ||
        result?.source === "unavailable"
        ? result.source
        : "unavailable";
      const unavailable = source === "unavailable";
      const forecast = !unavailable && Array.isArray(result?.forecast)
        ? result.forecast
        : [];
      return response.status(200).json({
        success: true,
        message: "Weather information retrieved",
        data: {
          city: "Hyderabad",
          timezone: "Asia/Kolkata",
          source,
          forecast,
          warnings: Array.isArray(result?.warnings)
            ? result.warnings
            : unavailable
              ? ["Weather information is unavailable"]
              : [],
        },
      });
    },
  };
}
