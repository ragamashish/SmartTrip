import { Router } from "express";
import { createEvaluationController } from "../controllers/evaluationController.js";

export function createEvaluationRouter(dependencies) {
  const router = Router();
  const controller = createEvaluationController(dependencies);
  router.get("/scenarios", controller.listScenarios);
  router.post("/run", controller.run);
  return router;
}
