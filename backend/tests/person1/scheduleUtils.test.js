import test from "node:test";
import assert from "node:assert/strict";

import {
  hasSufficientTravelTime,
  hasValidActivityDuration,
  isAttractionOpen,
  isWithinDailyTimeLimits,
} from "../../utils/scheduleUtils.js";

const openingHours = {
  monday: [["09:00", "12:00"], ["13:00", "17:00"]],
  tuesday: [],
  wednesday: [["09:00", "17:00"]],
  thursday: [["09:00", "17:00"]],
  friday: [["09:00", "17:00"]],
  saturday: [["09:00", "17:00"]],
  sunday: [["09:00", "17:00"]],
};

test("validates visits against multiple opening intervals and closed days", () => {
  assert.equal(
    isAttractionOpen({
      openingHours,
      date: "2027-01-04",
      startTime: "13:30",
      endTime: "14:30",
    }),
    true
  );
  assert.equal(
    isAttractionOpen({
      openingHours,
      date: "2027-01-04",
      startTime: "11:30",
      endTime: "13:30",
    }),
    false
  );
  assert.equal(
    isAttractionOpen({
      openingHours,
      date: "2027-01-05",
      startTime: "10:00",
      endTime: "11:00",
    }),
    false
  );
});

test("requires a complete activity to fit inside one opening window", () => {
  assert.equal(
    isAttractionOpen({
      openingHours,
      date: "2027-01-04",
      startTime: "09:00",
      endTime: "12:00",
    }),
    true
  );
  assert.equal(
    isAttractionOpen({
      openingHours,
      date: "2027-01-04",
      startTime: "11:00",
      endTime: "13:00",
    }),
    false
  );
});

test("rejects malformed opening-hour intervals and invalid dates", () => {
  assert.throws(
    () =>
      isAttractionOpen({
        openingHours: { monday: [["12:00", "09:00"]] },
        date: "2027-01-04",
        startTime: "10:00",
        endTime: "11:00",
      }),
    RangeError
  );
  assert.throws(
    () =>
      isAttractionOpen({
        openingHours: {
          monday: [["09:00", "12:00"], ["12:00", "09:00"]],
        },
        date: "2027-01-04",
        startTime: "10:00",
        endTime: "11:00",
      }),
    RangeError
  );
  assert.throws(
    () =>
      isAttractionOpen({
        openingHours,
        date: "2027-02-30",
        startTime: "10:00",
        endTime: "11:00",
      }),
    RangeError
  );
});

test("checks daily time limits at inclusive boundaries", () => {
  assert.equal(
    isWithinDailyTimeLimits({
      startTime: "09:00",
      endTime: "18:00",
      dailyStartTime: "09:00",
      dailyEndTime: "18:00",
    }),
    true
  );
  assert.equal(
    isWithinDailyTimeLimits({
      startTime: "08:59",
      endTime: "10:00",
      dailyStartTime: "09:00",
      dailyEndTime: "18:00",
    }),
    false
  );
  assert.equal(
    isWithinDailyTimeLimits({
      startTime: "17:00",
      endTime: "18:01",
      dailyStartTime: "09:00",
      dailyEndTime: "18:00",
    }),
    false
  );
});

test("checks duration consistency and travel-time-aware activity spacing", () => {
  assert.equal(
    hasValidActivityDuration({
      startTime: "10:00",
      endTime: "11:30",
      durationMinutes: 90,
    }),
    true
  );
  assert.equal(
    hasValidActivityDuration({
      startTime: "10:00",
      endTime: "11:30",
      durationMinutes: 60,
    }),
    false
  );
  assert.equal(
    hasSufficientTravelTime({
      previousEndTime: "10:00",
      nextStartTime: "10:20",
      travelDurationMinutes: 20,
    }),
    true
  );
  assert.equal(
    hasSufficientTravelTime({
      previousEndTime: "10:00",
      nextStartTime: "10:19",
      travelDurationMinutes: 20,
    }),
    false
  );
  assert.equal(
    hasSufficientTravelTime({
      previousEndTime: "10:00",
      nextStartTime: "10:02",
      travelDurationMinutes: 1.5,
    }),
    true
  );
  assert.throws(
    () =>
      hasSufficientTravelTime({
        previousEndTime: "10:00",
        nextStartTime: "10:20",
        travelDurationMinutes: -1,
      }),
    TypeError
  );
  assert.throws(
    () =>
      hasSufficientTravelTime({
        previousEndTime: "10:00",
        nextStartTime: "10:20",
        travelDurationMinutes: Number.NaN,
      }),
    TypeError
  );
});
