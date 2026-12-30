const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function assertInteger(value, name) {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`${name} must be a safe integer`);
  }
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function createUtcDate(dateString) {
  const match = DATE_PATTERN.exec(dateString);
  if (!match || !isValidDate(dateString)) {
    throw new RangeError(`Invalid calendar date: ${dateString}`);
  }

  const [, year, month, day] = match.map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/**
 * Returns whether a value is a valid 24-hour HH:mm time.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidTime(value) {
  return typeof value === "string" && TIME_PATTERN.test(value);
}

/**
 * Converts a strict HH:mm time to minutes after midnight.
 * @param {string} time
 * @returns {number}
 */
export function timeToMinutes(time) {
  if (typeof time !== "string") {
    throw new TypeError("time must be a string in HH:mm format");
  }
  if (!isValidTime(time)) {
    throw new RangeError(`Invalid time: ${time}`);
  }

  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Converts an integer minute-of-day value to strict HH:mm format.
 * @param {number} minutes
 * @returns {string}
 */
export function minutesToTime(minutes) {
  assertInteger(minutes, "minutes");
  if (minutes < 0 || minutes > 1439) {
    throw new RangeError("minutes must be between 0 and 1439");
  }

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

/**
 * Returns endTime minus startTime in minutes; the result may be negative.
 * @param {string} startTime
 * @param {string} endTime
 * @returns {number}
 */
export function differenceInMinutes(startTime, endTime) {
  return timeToMinutes(endTime) - timeToMinutes(startTime);
}

/**
 * Adds whole minutes without wrapping across a calendar day.
 * @param {string} time
 * @param {number} amount
 * @returns {string}
 */
export function addMinutes(time, amount) {
  assertInteger(amount, "amount");
  const result = timeToMinutes(time) + amount;
  if (result < 0 || result > 1439) {
    throw new RangeError("time arithmetic cannot cross a calendar-day boundary");
  }
  return minutesToTime(result);
}

/**
 * Tests whether two non-empty, half-open time intervals overlap.
 * Adjacent intervals do not overlap.
 * @param {string} startTimeA
 * @param {string} endTimeA
 * @param {string} startTimeB
 * @param {string} endTimeB
 * @returns {boolean}
 */
export function timeIntervalsOverlap(startTimeA, endTimeA, startTimeB, endTimeB) {
  const startA = timeToMinutes(startTimeA);
  const endA = timeToMinutes(endTimeA);
  const startB = timeToMinutes(startTimeB);
  const endB = timeToMinutes(endTimeB);

  if (startA >= endA || startB >= endB) {
    throw new RangeError("time intervals must have a start before their end");
  }

  return startA < endB && startB < endA;
}

/**
 * Returns whether a value is a real YYYY-MM-DD calendar date.
 * The check does not parse the value in the machine's local timezone.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDate(value) {
  if (typeof value !== "string") {
    return false;
  }

  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) {
    return false;
  }

  const daysPerMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day >= 1 && day <= daysPerMonth[month - 1];
}

/**
 * Adds a whole number of calendar days using UTC calendar operations.
 * @param {string} dateString
 * @param {number} amount
 * @returns {string}
 */
export function addDays(dateString, amount) {
  assertInteger(amount, "amount");
  const date = createUtcDate(dateString);
  date.setUTCDate(date.getUTCDate() + amount);

  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("date arithmetic result is outside the supported date range");
  }

  const year = date.getUTCFullYear();
  if (year < 1 || year > 9999) {
    throw new RangeError("date arithmetic result is outside YYYY-MM-DD range");
  }

  return [
    String(year).padStart(4, "0"),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

/**
 * Returns an ordered list of consecutive YYYY-MM-DD trip dates.
 * @param {string} startDate
 * @param {number} numberOfDays
 * @returns {string[]}
 */
export function getConsecutiveDates(startDate, numberOfDays) {
  assertInteger(numberOfDays, "numberOfDays");
  if (numberOfDays < 1) {
    throw new RangeError("numberOfDays must be greater than zero");
  }

  createUtcDate(startDate);
  return Array.from({ length: numberOfDays }, (_, index) =>
    addDays(startDate, index)
  );
}

/**
 * Returns the lowercase weekday key used by Attraction.openingHours.
 * @param {string} dateString
 * @returns {"sunday"|"monday"|"tuesday"|"wednesday"|"thursday"|"friday"|"saturday"}
 */
export function getWeekday(dateString) {
  const date = createUtcDate(dateString);
  return WEEKDAY_NAMES[date.getUTCDay()];
}
