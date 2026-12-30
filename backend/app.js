import express from "express";
import cors from "cors";
import { createProductionDependencies } from "./config/dependencies.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createAttractionRouter } from "./routes/attractionRoutes.js";
import { createEvaluationRouter } from "./routes/evaluationRoutes.js";
import { createTripRouter } from "./routes/tripRoutes.js";
import { createWeatherRouter } from "./routes/weatherRoutes.js";

export async function createApp({
  dependencies,
  tripService,
  frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173",
  logger = console,
} = {}) {
  const resolvedDependencies = dependencies ?? await createProductionDependencies({ logger });
  const resolvedTripService = tripService ?? resolvedDependencies.tripService;
  if (!resolvedTripService) {
    throw new TypeError("A trip service must be provided");
  }

  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: frontendUrl }));
  app.use(express.json({ limit: "256kb" }));

  app.get("/", (_request, response) => {
    response.status(200).json({
      success: true,
      message: "SmartTrip Backend is running",
      project: "SmartTrip",
      team: "TEAM PASS",
    });
  });

  app.get("/api/health", (_request, response) => {
    response.status(200).json({
      success: true,
      status: "healthy",
      service: "SmartTrip API",
    });
  });

  app.use("/api/attractions", createAttractionRouter(resolvedDependencies));
  app.use("/api/trips", createTripRouter(resolvedTripService));
  app.use("/api/weather", createWeatherRouter(resolvedDependencies));
  app.use("/api/evaluation", createEvaluationRouter(resolvedDependencies));
  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));
  return app;
}
