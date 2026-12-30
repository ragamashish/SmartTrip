import Trip from "../models/Trip.js";
import {
  ConflictServiceError,
  DatabaseUnavailableServiceError,
} from "./serviceErrors.js";

function sanitizeTrip(document) {
  if (!document) {
    return null;
  }
  const plain = typeof document.toObject === "function"
    ? document.toObject()
    : document;
  const { _id, __v, ...publicTrip } = plain;
  return publicTrip;
}

export class TripRepository {
  constructor({ model = Trip } = {}) {
    this.model = model;
  }

  assertConnected() {
    const readyState = this.model?.db?.readyState;
    if (readyState !== undefined && readyState !== 1) {
      throw new DatabaseUnavailableServiceError(
        new Error("MongoDB connection is not ready")
      );
    }
  }

  async create(trip) {
    this.assertConnected();
    try {
      return sanitizeTrip(await this.model.create(trip));
    } catch (error) {
      if (error?.name === "ValidationError") {
        throw error;
      }
      if (error?.code === 11000) {
        throw new ConflictServiceError(
          "Trip identifier already exists",
          "DUPLICATE_OPERATION"
        );
      }
      throw new DatabaseUnavailableServiceError(error);
    }
  }

  async findByTripId(tripId) {
    this.assertConnected();
    try {
      const query = this.model.findOne({ tripId });
      const document = typeof query.lean === "function"
        ? await query.lean().exec()
        : await query;
      return sanitizeTrip(document);
    } catch (error) {
      if (error instanceof Error && error.statusCode) {
        throw error;
      }
      throw new DatabaseUnavailableServiceError(error);
    }
  }

  async updateConditionally({
    tripId,
    expectedVersion,
    filter = {},
    set = {},
    historyEvent = null,
    incrementVersion = false,
  }) {
    this.assertConnected();
    const update = { $set: set };
    if (historyEvent) {
      update.$push = { history: historyEvent };
    }
    if (incrementVersion) {
      update.$inc = { version: 1 };
    }
    try {
      const query = this.model.findOneAndUpdate(
        { tripId, version: expectedVersion, ...filter },
        update,
        { new: true, runValidators: true, context: "query" }
      );
      const document = typeof query.lean === "function"
        ? await query.lean().exec()
        : await query;
      return sanitizeTrip(document);
    } catch (error) {
      if (error?.name === "ValidationError" || error?.code === 11000) {
        throw error;
      }
      throw new DatabaseUnavailableServiceError(error);
    }
  }
}

export function createTripRepository(options) {
  return new TripRepository(options);
}
