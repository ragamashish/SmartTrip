import { Router } from "express";
import { createTripController } from "../controllers/tripController.js";

export function createTripRouter(tripService) {
  const router = Router();
  const controller = createTripController(tripService);

  router.post("/generate", controller.generate);
  router.get("/:tripId", controller.get);
  router.post("/:tripId/activities/:activityId/complete", controller.completeActivity);
  router.post("/:tripId/disruptions", controller.applyDisruption);
  router.post("/:tripId/recovery", controller.retryRecovery);
  router.post("/:tripId/recovery/:proposalId/accept", controller.acceptRecovery);
  router.post("/:tripId/recovery/:proposalId/reject", controller.rejectRecovery);

  return router;
}
