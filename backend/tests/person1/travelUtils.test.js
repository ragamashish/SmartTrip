import test from "node:test";
import assert from "node:assert/strict";

import { lookupTravelEstimate } from "../../utils/travelUtils.js";

const travelMatrix = {
  START: {
    HYD001: {
      durationMinutes: 18,
      distanceKm: 4.2,
      estimatedCost: 45,
      source: "estimated",
    },
  },
  HYD001: {
    START: {
      durationMinutes: 24,
      distanceKm: 4.8,
      estimatedCost: 55,
      source: "osrm",
    },
  },
};

test("looks up START and attraction estimates without changing their shape", () => {
  const estimate = lookupTravelEstimate({
    travelMatrix,
    fromLocationId: "START",
    toLocationId: "HYD001",
  });
  assert.deepEqual(estimate, {
    durationMinutes: 18,
    distanceKm: 4.2,
    estimatedCost: 45,
    source: "estimated",
  });
  assert.equal(estimate, travelMatrix.START.HYD001);
});

test("uses directed estimates and never assumes symmetry", () => {
  assert.equal(
    lookupTravelEstimate({
      travelMatrix,
      fromLocationId: "HYD001",
      toLocationId: "START",
    }).durationMinutes,
    24
  );
  assert.throws(
    () =>
      lookupTravelEstimate({
        travelMatrix,
        fromLocationId: "HYD002",
        toLocationId: "START",
      }),
    /Missing travel estimate from HYD002 to START/
  );
});

test("reports a missing directed pair instead of fabricating a fallback", () => {
  assert.throws(
    () =>
      lookupTravelEstimate({
        travelMatrix,
        fromLocationId: "START",
        toLocationId: "HYD002",
      }),
    RangeError
  );
});

test("rejects malformed identifiers, matrices, and estimate structures", () => {
  assert.throws(
    () => lookupTravelEstimate({ travelMatrix: [], fromLocationId: "START", toLocationId: "HYD001" }),
    TypeError
  );
  assert.throws(
    () => lookupTravelEstimate({ travelMatrix, fromLocationId: "", toLocationId: "HYD001" }),
    TypeError
  );
  assert.throws(
    () =>
      lookupTravelEstimate({
        travelMatrix: { START: { HYD001: { durationMinutes: -1 } } },
        fromLocationId: "START",
        toLocationId: "HYD001",
      }),
    TypeError
  );
});
