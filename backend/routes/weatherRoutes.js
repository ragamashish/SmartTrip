import { Router } from "express";
import { createWeatherController } from "../controllers/weatherController.js";

export function createWeatherRouter(dependencies) {
  const router = Router();
  const controller = createWeatherController(dependencies);
  router.get("/", controller.get);
  return router;
}
