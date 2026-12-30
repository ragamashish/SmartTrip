import test from "node:test";
import assert from "node:assert/strict";
import { DATABASE_NAME, connectDatabase } from "../../config/database.js";
import { TripRepository } from "../../services/tripRepository.js";

test("database config requires MONGODB_URI without opening a connection", async () => {
  await assert.rejects(connectDatabase({ uri: "" }), (error) => {
    assert.equal(error.name, "TypeError");
    assert.match(error.message, /MONGODB_URI/);
    return true;
  });
  assert.equal(DATABASE_NAME, "smarttrip");
});

test("repository uses one version-conditional MongoDB update and strips internal fields", async () => {
  let captured;
  const updatedDocument = {
    _id: "internal-id",
    __v: 7,
    tripId: "TRIP-REPOSITORY-001",
    version: 3,
    status: "feasible",
  };
  const model = {
    db: { readyState: 1 },
    findOneAndUpdate(filter, update, options) {
      captured = { filter, update, options };
      return {
        lean() {
          return {
            async exec() {
              return updatedDocument;
            },
          };
        },
      };
    },
  };
  const repository = new TripRepository({ model });
  const result = await repository.updateConditionally({
    tripId: "TRIP-REPOSITORY-001",
    expectedVersion: 2,
    filter: {
      recoveryProposals: {
        $elemMatch: { proposalId: "REC001", status: "pending" },
      },
    },
    set: { status: "feasible" },
    historyEvent: { eventId: "EVT001" },
    incrementVersion: true,
  });
  assert.deepEqual(captured.filter, {
    tripId: "TRIP-REPOSITORY-001",
    version: 2,
    recoveryProposals: {
      $elemMatch: { proposalId: "REC001", status: "pending" },
    },
  });
  assert.deepEqual(captured.update, {
    $set: { status: "feasible" },
    $push: { history: { eventId: "EVT001" } },
    $inc: { version: 1 },
  });
  assert.equal(captured.options.runValidators, true);
  assert.equal(result.tripId, "TRIP-REPOSITORY-001");
  assert.equal(Object.hasOwn(result, "_id"), false);
  assert.equal(Object.hasOwn(result, "__v"), false);
});

test("repository fails fast while MongoDB is disconnected instead of buffering a request", async () => {
  let queried = false;
  const repository = new TripRepository({
    model: {
      db: { readyState: 0 },
      findOne() {
        queried = true;
      },
    },
  });
  await assert.rejects(repository.findByTripId("TRIP-REPOSITORY-001"), (error) => {
    assert.equal(error.statusCode, 503);
    assert.equal(error.code, "DATABASE_UNAVAILABLE");
    return true;
  });
  assert.equal(queried, false);
});
