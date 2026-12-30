import test from "node:test";
import assert from "node:assert/strict";

import {
  calculatePreservation,
  identifyChanges,
} from "../../utils/preservationUtils.js";

const makeActivity = (activityId, overrides = {}) => ({
  activityId,
  type: "attraction",
  attractionId: activityId.replace("ACT", "HYD"),
  commitmentId: null,
  startTime: "10:00",
  endTime: "11:00",
  status: "upcoming",
  isFixed: false,
  ...overrides,
});

const makeDay = (dayNumber, activities, date = `2027-01-0${dayNumber}`) => ({
  dayNumber,
  date,
  activities,
});

test("counts unchanged unaffected remaining activities", () => {
  const original = [makeDay(1, [makeActivity("ACT001"), makeActivity("ACT002")])];
  assert.deepEqual(
    calculatePreservation({
      originalItinerary: original,
      proposedItinerary: structuredClone(original),
      affectedActivityIds: [],
    }),
    {
      unaffectedActivityCount: 2,
      preservedActivityCount: 2,
      preservationRate: 100,
    }
  );
  assert.deepEqual(
    identifyChanges({
      originalItinerary: original,
      proposedItinerary: structuredClone(original),
    }),
    []
  );
});

test("excludes affected, completed, cancelled, and fixed activities from the denominator", () => {
  const original = [
    makeDay(1, [
      makeActivity("ACT001", { status: "completed" }),
      makeActivity("ACT002", { status: "cancelled" }),
      makeActivity("ACT003", { isFixed: true }),
      makeActivity("ACT004"),
    ]),
  ];
  const result = calculatePreservation({
    originalItinerary: original,
    proposedItinerary: structuredClone(original),
    affectedActivityIds: ["ACT004"],
  });
  assert.deepEqual(result, {
    unaffectedActivityCount: 0,
    preservedActivityCount: 0,
    preservationRate: null,
  });
});

test("returns null for an empty preservation denominator", () => {
  assert.deepEqual(
    calculatePreservation({
      originalItinerary: [],
      proposedItinerary: [],
      affectedActivityIds: [],
    }),
    {
      unaffectedActivityCount: 0,
      preservedActivityCount: 0,
      preservationRate: null,
    }
  );
});

test("identifies moved and rescheduled activities by stable activity ID", () => {
  const original = [
    makeDay(1, [makeActivity("ACT001"), makeActivity("ACT002")]),
  ];
  const proposed = [
    makeDay(1, [
      makeActivity("ACT002", { startTime: "11:00", endTime: "12:00" }),
    ]),
    makeDay(2, [makeActivity("ACT001")], "2027-01-11"),
  ];
  const changes = identifyChanges({
    originalItinerary: original,
    proposedItinerary: proposed,
  });
  assert.deepEqual(changes.map(({ changeType, oldActivityId, newActivityId }) => ({
    changeType,
    oldActivityId,
    newActivityId,
  })), [
    { changeType: "moved", oldActivityId: "ACT001", newActivityId: "ACT001" },
    { changeType: "rescheduled", oldActivityId: "ACT002", newActivityId: "ACT002" },
  ]);
});

test("reports unpaired new IDs as added and missing old IDs as removed", () => {
  const changes = identifyChanges({
    originalItinerary: [makeDay(1, [makeActivity("ACT001")])],
    proposedItinerary: [makeDay(1, [makeActivity("ACT009")])],
  });
  assert.deepEqual(changes.map((change) => change.changeType), ["removed", "added"]);
  assert.equal(changes[0].newActivityId, null);
  assert.equal(changes[1].oldActivityId, null);
});

test("treats a proposed cancelled activity as removed from the active schedule", () => {
  const changes = identifyChanges({
    originalItinerary: [makeDay(1, [makeActivity("ACT001")])],
    proposedItinerary: [
      makeDay(1, [makeActivity("ACT001", { status: "cancelled" })]),
    ],
  });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changeType, "removed");
});

test("rejects reactivating a cancelled activity ID", () => {
  assert.throws(
    () =>
      identifyChanges({
        originalItinerary: [
          makeDay(1, [makeActivity("ACT001", { status: "cancelled" })]),
        ],
        proposedItinerary: [makeDay(1, [makeActivity("ACT001")])],
      }),
    /cancelled activityId ACT001 cannot be reactivated/
  );
});

test("reports changes to completed and fixed activities for invariant checking", () => {
  const changes = identifyChanges({
    originalItinerary: [
      makeDay(1, [
        makeActivity("ACT001", { status: "completed" }),
        makeActivity("ACT002", { isFixed: true }),
      ]),
    ],
    proposedItinerary: [
      makeDay(1, [makeActivity("ACT001", { status: "completed" })]),
    ],
  });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changeType, "removed");
  assert.equal(changes[0].oldActivityId, "ACT002");
});

test("rejects reused activity IDs with a different attraction identity", () => {
  assert.throws(
    () =>
      identifyChanges({
        originalItinerary: [makeDay(1, [makeActivity("ACT001")])],
        proposedItinerary: [
          makeDay(1, [
            makeActivity("ACT001", { attractionId: "HYD999" }),
          ]),
        ],
      }),
    /reused for a different activity identity/
  );
});
