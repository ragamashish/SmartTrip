import { Router } from "express";
import { createAttractionController } from "../controllers/attractionController.js";

export function createAttractionRouter(dependencies) {
  const router = Router();
  const controller = createAttractionController(dependencies);
  router.get("/", controller.list);
  return router;
}
