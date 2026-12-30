import test from "node:test";
import assert from "node:assert/strict";

import {
  addDays,
  addMinutes,
  differenceInMinutes,
  getConsecutiveDates,
  getWeekday,
  isValidDate,
  isValidTime,
  minutesToTime,
  timeIntervalsOverlap,
  timeToMinutes,
} from "../../utils/dateTimeUtils.js";

test("strictly validates and converts HH:mm values", () => {
  assert.equal(isValidTime("00:00"), true);
  assert.equal(isValidTime("23:59"), true);
  assert.equal(isValidTime("24:00"), false);
  assert.equal(isValidTime("9:05"), false);
  assert.equal(isValidTime("12:60"), false);
  assert.equal(timeToMinutes("09:30"), 570);
  assert.equal(minutesToTime(570), "09:30");
  assert.throws(() => timeToMinutes("9:30"), RangeError);
  assert.throws(() => minutesToTime(1440), RangeError);
});

test("time arithmetic is signed and does not wrap across midnight", () => {
  assert.equal(differenceInMinutes("10:00", "09:30"), -30);
  assert.equal(addMinutes("23:50", -20), "23:30");
  assert.equal(addMinutes("23:50", 9), "23:59");
  assert.throws(() => addMinutes("23:50", 10), RangeError);
});

test("time intervals treat adjacent boundaries as non-overlapping", () => {
  assert.equal(timeIntervalsOverlap("09:00", "10:00", "10:00", "11:00"), false);
  assert.equal(timeIntervalsOverlap("09:00", "10:30", "10:00", "11:00"), true);
  assert.equal(timeIntervalsOverlap("10:00", "11:00", "09:00", "10:00"), false);
  assert.throws(
    () => timeIntervalsOverlap("10:00", "10:00", "11:00", "12:00"),
    RangeError
  );
});

test("validates leap years and rejects invalid calendar dates", () => {
  assert.equal(isValidDate("2024-02-29"), true);
  assert.equal(isValidDate("2000-02-29"), true);
  assert.equal(isValidDate("1900-02-29"), false);
  assert.equal(isValidDate("2025-02-29"), false);
  assert.equal(isValidDate("2026-13-01"), false);
  assert.equal(isValidDate("2026-1-01"), false);
  assert.equal(isValidDate("0000-01-01"), false);
});

test("calendar arithmetic handles leap days, year boundaries, and weekdays in UTC", () => {
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2024-02-29", 1), "2024-03-01");
  assert.equal(addDays("2025-01-01", -1), "2024-12-31");
  assert.deepEqual(getConsecutiveDates("2024-12-30", 4), [
    "2024-12-30",
    "2024-12-31",
    "2025-01-01",
    "2025-01-02",
  ]);
  assert.equal(getWeekday("2024-02-29"), "thursday");
  assert.throws(() => addDays("2024-01-01", 1.5), TypeError);
  assert.throws(() => addDays("2024-01-01", Number.MAX_SAFE_INTEGER), RangeError);
  assert.throws(() => addDays("0001-01-01", -1), RangeError);
  assert.throws(() => addDays("9999-12-31", 1), RangeError);
  assert.throws(() => getConsecutiveDates("2024-01-01", 0), RangeError);
});
