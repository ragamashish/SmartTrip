import { randomUUID } from "node:crypto";
import { generateItinerary } from "../algorithms/generator.js";
import { recoverItinerary } from "../algorithms/recovery.js";
import { validateItinerary } from "../algorithms/validator.js";
import { calculateBudget } from "../utils/budgetUtils.js";
import { timeToMinutes } from "../utils/dateTimeUtils.js";
import { TripRepository } from "./tripRepository.js";
import {
  ConflictServiceError,
  DependencyUnavailableServiceError,
  NotFoundServiceError,
  ServiceError,
  UnprocessableServiceError,
  ValidationServiceError,
  VersionConflictServiceError,
} from "./serviceErrors.js";
import {
  validateActivityCompletion,
  validateDisruptionInput,
  validateExpectedVersion,
  validatePreferences,
  validateProposalIdentifiers,
  validateTripId,
} from "./tripValidation.js";

const EMPTY_CONTEXT = Object.freeze({
  attractions: [],
  weatherForecast: [],
  crowdEstimates: [],
  travelMatrix: {},
  activeDisruptions: [],
  currentTrip: null,
});

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertServiceInput(value, name) {
  if (!isRecord(value)) {
    throw new ValidationServiceError(`${name} must be an object`);
  }
}

function defaultPlanningContext() {
  throw new DependencyUnavailableServiceError(
    "Planning context services are not configured",
    { dependency: "Person 3 attraction, weather, crowd, and travel providers" }
  );
}

function newId(prefix) {
  return `${prefix}-${randomUUID()}`;
}

function nowDate(clock) {
  const value = clock();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError("clock must return a valid date");
  }
  return date;
}

function cloneTrip(trip) {
  return {
    ...trip,
    preferences: { ...trip.preferences },
    itinerary: trip.itinerary.map((day) => ({
      ...day,
      activities: day.activities.map((activity) => ({ ...activity })),
    })),
    budget: { ...trip.budget },
    progress: {
      ...trip.progress,
      currentLocation: { ...trip.progress.currentLocation },
    },
    disruptions: [...(trip.disruptions ?? [])],
    recoveryProposals: [...(trip.recoveryProposals ?? [])],
    history: [...(trip.history ?? [])],
  };
}

function publicTrip(trip) {
  if (!trip) {
    return null;
  }
  const { _id, __v, ...safeTrip } = trip;
  return safeTrip;
}

function historyEvent(id, eventType, previousVersion, newVersion, referenceId, details, createdAt) {
  return {
    eventId: id("EVT"),
    eventType,
    previousVersion,
    newVersion,
    referenceId: referenceId ?? null,
    details: details ?? {},
    createdAt,
  };
}

function supersedePendingProposals(proposals, decidedAt) {
  const next = proposals.map((proposal) => {
    if (proposal.status !== "pending") {
      return proposal;
    }
    return { ...proposal, status: "superseded", decidedAt };
  });
  return next;
}

function flattenActivities(itinerary) {
  return itinerary.flatMap((day) =>
    day.activities.map((activity) => ({
      dayNumber: day.dayNumber,
      date: day.date,
      activity,
    }))
  );
}

function preservesCompletedAndFixed(original, candidate) {
  const proposedById = new Map(
    flattenActivities(candidate).map((entry) => [entry.activity.activityId, entry])
  );
  return flattenActivities(original).every(({ dayNumber, date, activity }) => {
    if (activity.status !== "completed" && !activity.isFixed) {
      return true;
    }
    const proposed = proposedById.get(activity.activityId);
    if (!proposed) {
      return false;
    }
    const next = proposed.activity;
    if (
      proposed.dayNumber !== dayNumber ||
      proposed.date !== date ||
      next.activityId !== activity.activityId ||
      next.type !== activity.type ||
      next.attractionId !== activity.attractionId ||
      next.commitmentId !== activity.commitmentId ||
      next.startTime !== activity.startTime ||
      next.endTime !== activity.endTime ||
      next.durationMinutes !== activity.durationMinutes ||
      next.estimatedCost !== activity.estimatedCost ||
      next.status !== activity.status ||
      next.isFixed !== activity.isFixed ||
      next.location?.latitude !== activity.location?.latitude ||
      next.location?.longitude !== activity.location?.longitude ||
      JSON.stringify(next.travelFromPrevious) !==
        JSON.stringify(activity.travelFromPrevious)
    ) {
      return false;
    }
    return activity.status !== "completed" ||
      JSON.stringify(next) === JSON.stringify(activity);
  });
}

function hasActiveActivities(itinerary) {
  return flattenActivities(itinerary).some(
    ({ activity }) => activity.status === "upcoming" || activity.status === "disrupted"
  );
}

function tripStatus(itinerary, validation) {
  if (!hasActiveActivities(itinerary)) {
    return "completed";
  }
  return validation.isFeasible ? "feasible" : "disrupted";
}

function activeDisruptions(trip) {
  return (trip.disruptions ?? []).filter((item) => item.status === "active");
}

function pendingProposalsFilter(proposals) {
  const pendingIds = proposals
    .filter((proposal) => proposal.status === "pending")
    .map((proposal) => proposal.proposalId);
  const conditions = [
    {
      $nor: [{
        recoveryProposals: {
          $elemMatch: {
            status: "pending",
            proposalId: { $nin: pendingIds },
          },
        },
      }],
    },
    ...pendingIds.map((proposalId) => ({
      recoveryProposals: {
        $elemMatch: { proposalId, status: "pending" },
      },
    })),
  ];
  return { $and: conditions };
}

function normalizeContext(context, trip = null) {
  if (
    !isRecord(context) ||
    !Array.isArray(context.attractions) ||
    !Array.isArray(context.weatherForecast) ||
    !Array.isArray(context.crowdEstimates) ||
    !isRecord(context.travelMatrix) ||
    !Array.isArray(context.activeDisruptions)
  ) {
    throw new DependencyUnavailableServiceError(
      "Planning context provider returned an incomplete context",
      { dependency: "planning context" }
    );
  }
  const byId = new Map();
  for (const disruption of context.activeDisruptions ?? []) {
    byId.set(disruption.disruptionId, disruption);
  }
  for (const disruption of trip?.disruptions ?? []) {
    byId.set(disruption.disruptionId, disruption);
  }
  return {
    ...EMPTY_CONTEXT,
    ...context,
    activeDisruptions: [...byId.values()].filter((item) => item.status === "active"),
    currentTrip: trip,
  };
}

function validateAgainstTrip(validate, trip, itinerary, context, actualSpent = trip.budget.actualSpent) {
  return validate({
    itinerary,
    preferences: trip.preferences,
    context: normalizeContext(context, trip),
    actualSpent,
  });
}

function assertExpectedVersion(trip, expectedVersion) {
  if (trip.version !== expectedVersion) {
    throw new VersionConflictServiceError(expectedVersion, trip.version);
  }
}

function getActivity(trip, activityId) {
  for (const day of trip.itinerary) {
    const activity = day.activities.find((item) => item.activityId === activityId);
    if (activity) {
      return { day, activity };
    }
  }
  throw new NotFoundServiceError("Activity", "ACTIVITY_NOT_FOUND", {
    key: "activityId",
    value: activityId,
  });
}

function getProposal(trip, proposalId) {
  const proposal = trip.recoveryProposals.find((item) => item.proposalId === proposalId);
  if (!proposal) {
    throw new NotFoundServiceError("Recovery proposal", "PROPOSAL_NOT_FOUND", {
      key: "proposalId",
      value: proposalId,
    });
  }
  return proposal;
}

function makeTriggerForRetry(trip, id, createdAt) {
  const latestActive = activeDisruptions(trip)
    .slice()
    .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt))[0];
  if (latestActive) {
    return { disruption: latestActive, persisted: true };
  }
  return {
    persisted: false,
    disruption: {
      disruptionId: id("RETRY"),
      type: "unexpected_expense",
      source: "user_reported",
      affectedActivityIds: [],
      affectedAttractionIds: [],
      date: null,
      startTime: null,
      endTime: null,
      details: { amount: 0, reason: "Retry recovery for the current trip state" },
      status: "active",
      createdAt,
    },
  };
}

function makeProposal({ trip, result, trigger, persistedTrigger, id, createdAt }) {
  const feasible = result.isFeasible === true;
  if (feasible && (
    !Array.isArray(result.proposedItinerary) ||
    !result.proposedBudget ||
    !result.validation?.isFeasible
  )) {
    throw new TypeError("recovery algorithm returned an incomplete feasible proposal");
  }
  if (!feasible && (
    !result.validation ||
    result.recoveryLevel !== "none" ||
    result.proposedItinerary?.length !== 0 ||
    result.proposedBudget !== null
  )) {
    throw new TypeError("recovery algorithm returned an incomplete failure result");
  }
  return {
    proposalId: id("REC"),
    tripId: trip.tripId,
    baseVersion: trip.version,
    disruptionId: persistedTrigger ? trigger.disruptionId : null,
    recoveryLevel: result.recoveryLevel,
    status: feasible ? "pending" : "no_feasible_recovery",
    isFeasible: feasible,
    proposedItinerary: result.proposedItinerary,
    proposedBudget: result.proposedBudget,
    validation: result.validation,
    changes: result.changes ?? [],
    preservationRate: result.preservationRate ?? null,
    replanningTimeMs: result.replanningTimeMs,
    attemptedLevels: result.attemptedLevels ?? [],
    searchLimitReached: result.searchLimitReached === true,
    explanation: result.explanation,
    createdAt,
    decidedAt: null,
  };
}

export function createTripService({
  repository = new TripRepository(),
  buildPlanningContext = defaultPlanningContext,
  generate = generateItinerary,
  recover = recoverItinerary,
  validate = validateItinerary,
  calculateTripBudget = calculateBudget,
  clock = () => new Date(),
  idGenerator = newId,
} = {}) {
  async function getRequiredTrip(tripId) {
    validateTripId(tripId);
    const trip = await repository.findByTripId(tripId);
    if (!trip) {
      throw new NotFoundServiceError("Trip", "TRIP_NOT_FOUND", {
        key: "tripId",
        value: tripId,
      });
    }
    return publicTrip(trip);
  }

  async function getContext(trip, operation) {
    try {
      const context = await buildPlanningContext(trip, operation);
      return normalizeContext(context, trip);
    } catch (error) {
      if (error instanceof ServiceError) {
        throw error;
      }
      throw new DependencyUnavailableServiceError(
        "Required planning context is unavailable",
        { operation },
        error
      );
    }
  }

  async function conditionalUpdate(args, expectedVersion, failureDetails = {}) {
    const updated = await repository.updateConditionally({
      ...args,
      expectedVersion,
    });
    if (updated) {
      return publicTrip(updated);
    }
    const current = await getRequiredTrip(args.tripId);
    if (current.version !== expectedVersion) {
      throw new VersionConflictServiceError(expectedVersion, current.version);
    }
    throw new ConflictServiceError(
      failureDetails.message ?? "Trip state no longer permits this operation",
      failureDetails.code ?? "INVALID_TRIP_STATE",
      failureDetails.details ?? { tripId: args.tripId }
    );
  }

  async function persistProposal(trip, proposal, result, trigger, context) {
    const at = nowDate(clock);
    const proposals = supersedePendingProposals(trip.recoveryProposals, at);
    const nextProposals = [...proposals, proposal];
    const nextStatus = proposal.isFeasible
      ? "recovery_pending"
      : "no_feasible_recovery";
    const eventType = proposal.isFeasible ? "recovery_proposed" : "recovery_failed";
    const nextTrip = await conditionalUpdate({
      tripId: trip.tripId,
      filter: pendingProposalsFilter(trip.recoveryProposals),
      set: {
        recoveryProposals: nextProposals,
        status: nextStatus,
      },
      historyEvent: historyEvent(
        idGenerator,
        eventType,
        trip.version,
        trip.version,
        proposal.proposalId,
        {
          disruptionId: proposal.disruptionId,
          recoveryLevel: proposal.recoveryLevel,
          isFeasible: proposal.isFeasible,
        },
        at
      ),
    }, trip.version, {
      code: "INVALID_PROPOSAL_STATUS",
      message: "Another recovery proposal is already pending",
    });
    return {
      trip: nextTrip,
      recoveryRequired: true,
      proposal,
      context,
      result,
      trigger,
    };
  }

  async function createRecoveryProposal(trip, trigger, context, persistedTrigger) {
    const result = await recover({
      trip,
      disruption: trigger,
      context: normalizeContext(context, trip),
    });
    const createdAt = nowDate(clock);
    const proposal = makeProposal({
      trip,
      result,
      trigger,
      persistedTrigger,
      id: idGenerator,
      createdAt,
    });
    return persistProposal(trip, proposal, result, trigger, context);
  }

  async function createTrip(preferences) {
    validatePreferences(preferences);
    const context = normalizeContext(await getContext(null, { type: "generate" }));
    const result = generate({ preferences, context });
    if (result?.isFeasible !== true || !result.validation?.isFeasible) {
      throw new UnprocessableServiceError(
        "No feasible itinerary found",
        "NO_FEASIBLE_ITINERARY",
        {
          validation: result?.validation ?? null,
          searchLimitReached: result?.searchLimitReached === true,
        }
      );
    }
    if (!Array.isArray(result.itinerary) || !result.budget) {
      throw new TypeError("itinerary generator returned an incomplete feasible result");
    }
    const createdAt = nowDate(clock);
    const tripId = idGenerator("TRIP");
    const budget = calculateTripBudget({
      totalBudget: preferences.totalBudget,
      actualSpent: 0,
      itinerary: result.itinerary,
    });
    const trip = {
      tripId,
      version: 1,
      status: "feasible",
      preferences,
      itinerary: result.itinerary,
      budget,
      progress: {
        currentDayNumber: 1,
        currentDate: preferences.startDate,
        currentTime: preferences.dailyStartTime,
        currentLocation: preferences.startLocation,
      },
      disruptions: [],
      recoveryProposals: [],
      history: [
        historyEvent(idGenerator, "trip_generated", null, 1, tripId, {}, createdAt),
      ],
      validation: result.validation,
    };
    try {
      return await repository.create(trip);
    } catch (error) {
      if (error?.name === "ValidationError") {
        throw new TypeError(`Generated trip failed model validation: ${error.message}`, {
          cause: error,
        });
      }
      if (error instanceof ServiceError) {
        throw error;
      }
      throw new DatabaseUnavailableServiceError(error);
    }
  }

  async function getTrip(tripId) {
    return getRequiredTrip(tripId);
  }

  async function completeActivity(input) {
    assertServiceInput(input, "activity completion");
    const {
      tripId,
      activityId,
      expectedVersion,
      actualCost,
      completedDate,
      completedTime,
    } = input;
    validateTripId(tripId);
    validateActivityCompletion({
      activityId,
      expectedVersion,
      actualCost,
      completedDate,
      completedTime,
    });
    const current = await getRequiredTrip(tripId);
    assertExpectedVersion(current, expectedVersion);
    const { day, activity } = getActivity(current, activityId);
    if (activity.status === "completed") {
      throw new ConflictServiceError(
        "Activity has already been completed",
        "DUPLICATE_OPERATION",
        { activityId }
      );
    }
    if (activity.status !== "upcoming" && activity.status !== "disrupted") {
      throw new ConflictServiceError(
        "Activity cannot be completed in its current state",
        "INVALID_ACTIVITY_STATUS",
        { activityId, status: activity.status }
      );
    }
    if (
      completedDate !== day.date ||
      timeToMinutes(completedTime) < timeToMinutes(activity.endTime)
    ) {
      throw new ConflictServiceError(
        "Completion must occur on the scheduled date and at or after the activity end time",
        "INVALID_PROGRESS",
        { activityId, scheduledDate: day.date, scheduledEndTime: activity.endTime }
      );
    }
    const progress = current.progress;
    if (
      completedDate < progress.currentDate ||
      (completedDate === progress.currentDate &&
        timeToMinutes(completedTime) < timeToMinutes(progress.currentTime))
    ) {
      throw new ConflictServiceError(
        "Trip progress cannot move backward",
        "INVALID_PROGRESS",
        { currentDate: progress.currentDate, currentTime: progress.currentTime }
      );
    }

    const completedAt = nowDate(clock);
    const next = cloneTrip(current);
    const nextDay = next.itinerary.find((item) => item.dayNumber === day.dayNumber);
    const nextActivity = nextDay.activities.find((item) => item.activityId === activityId);
    nextActivity.status = "completed";
    nextActivity.actualCost = actualCost;
    nextActivity.completedAt = completedAt;
    next.progress = {
      currentDayNumber: day.dayNumber,
      currentDate: completedDate,
      currentTime: completedTime,
      currentLocation: { ...activity.location },
    };
    next.budget = calculateBudget({
      totalBudget: next.preferences.totalBudget,
      actualSpent: current.budget.actualSpent + actualCost,
      itinerary: next.itinerary,
    });
    const context = await getContext(next, { type: "completeActivity" });
    next.validation = validateAgainstTrip(
      validate,
      next,
      next.itinerary,
      context,
      next.budget.actualSpent
    );
    const proposals = supersedePendingProposals(next.recoveryProposals, completedAt);
    next.recoveryProposals = proposals;
    next.status = tripStatus(next.itinerary, next.validation);
    const event = historyEvent(
      idGenerator,
      "activity_completed",
      current.version,
      current.version + 1,
      activityId,
      { actualCost, completedDate, completedTime },
      completedAt
    );
    const persisted = await conditionalUpdate({
      tripId,
      filter: {
        itinerary: {
          $elemMatch: {
            activities: {
              $elemMatch: { activityId, status: activity.status },
            },
          },
        },
      },
      set: {
        itinerary: next.itinerary,
        budget: next.budget,
        progress: next.progress,
        validation: next.validation,
        status: next.status,
        recoveryProposals: next.recoveryProposals,
      },
      historyEvent: event,
      incrementVersion: true,
    }, expectedVersion, {
      code: "DUPLICATE_OPERATION",
      message: "Activity state changed before completion could be committed",
      details: { activityId },
    });
    return persisted;
  }

  async function applyDisruption(input) {
    assertServiceInput(input, "disruption application");
    const { tripId, expectedVersion, disruption } = input;
    validateTripId(tripId);
    validateExpectedVersion(expectedVersion);
    validateDisruptionInput(disruption);
    const current = await getRequiredTrip(tripId);
    assertExpectedVersion(current, expectedVersion);

    const createdAt = nowDate(clock);
    const committedDisruption = {
      ...disruption,
      disruptionId: idGenerator("DIS"),
      status: "active",
      createdAt,
    };
    const next = cloneTrip(current);
    next.disruptions = [...next.disruptions, committedDisruption];
    const proposals = supersedePendingProposals(next.recoveryProposals, createdAt);
    next.recoveryProposals = proposals;
    if (committedDisruption.type === "unexpected_expense") {
      next.budget = calculateBudget({
        totalBudget: next.preferences.totalBudget,
        actualSpent: next.budget.actualSpent + committedDisruption.details.amount,
        itinerary: next.itinerary,
      });
    }
    const context = await getContext(next, {
      type: "applyDisruption",
      disruption: committedDisruption,
    });
    next.validation = validateAgainstTrip(
      validate,
      next,
      next.itinerary,
      context,
      next.budget.actualSpent
    );
    const recoveryRequired = !next.validation.isFeasible;
    next.status = recoveryRequired
      ? "disrupted"
      : tripStatus(next.itinerary, next.validation);
    const eventDetails = committedDisruption.type === "unexpected_expense"
      ? {
          amount: committedDisruption.details.amount,
          reason: committedDisruption.details.reason,
        }
      : { type: committedDisruption.type };
    const event = historyEvent(
      idGenerator,
      "disruption_applied",
      current.version,
      current.version + 1,
      committedDisruption.disruptionId,
      eventDetails,
      createdAt
    );
    const committed = await conditionalUpdate({
      tripId,
      set: {
        disruptions: next.disruptions,
        recoveryProposals: next.recoveryProposals,
        budget: next.budget,
        validation: next.validation,
        status: next.status,
      },
      historyEvent: event,
      incrementVersion: true,
    }, expectedVersion);

    if (!recoveryRequired) {
      return { trip: committed, recoveryRequired: false, proposal: null };
    }

    const result = await createRecoveryProposal(
      committed,
      committedDisruption,
      normalizeContext(context, committed),
      true
    );
    return {
      trip: result.trip,
      recoveryRequired: true,
      proposal: result.proposal,
    };
  }

  async function retryRecovery(input) {
    assertServiceInput(input, "recovery retry");
    const { tripId, expectedVersion } = input;
    validateTripId(tripId);
    validateExpectedVersion(expectedVersion);
    const current = await getRequiredTrip(tripId);
    assertExpectedVersion(current, expectedVersion);
    const context = await getContext(current, { type: "retryRecovery" });
    const validation = validateAgainstTrip(
      validate,
      current,
      current.itinerary,
      context,
      current.budget.actualSpent
    );
    if (validation.isFeasible) {
      return { trip: current, recoveryRequired: false, proposal: null };
    }
    const at = nowDate(clock);
    const trigger = makeTriggerForRetry(current, idGenerator, at);
    const next = await createRecoveryProposal(
      current,
      trigger.disruption,
      context,
      trigger.persisted
    );
    return {
      trip: next.trip,
      recoveryRequired: true,
      proposal: next.proposal,
    };
  }

  async function acceptRecovery(input) {
    assertServiceInput(input, "recovery acceptance");
    const { tripId, proposalId, expectedVersion } = input;
    validateTripId(tripId);
    validateProposalIdentifiers(proposalId, expectedVersion);
    const current = await getRequiredTrip(tripId);
    assertExpectedVersion(current, expectedVersion);
    const proposal = getProposal(current, proposalId);
    if (proposal.status !== "pending") {
      throw new ConflictServiceError(
        "Recovery proposal is not pending",
        "INVALID_PROPOSAL_STATUS",
        { proposalId, status: proposal.status }
      );
    }
    if (proposal.baseVersion !== current.version) {
      throw new VersionConflictServiceError(proposal.baseVersion, current.version);
    }
    if (!proposal.isFeasible || proposal.proposedItinerary.length === 0) {
      throw new ConflictServiceError(
        "Only feasible recovery proposals can be accepted",
        "INVALID_PROPOSAL_STATUS",
        { proposalId }
      );
    }
    const decidedAt = nowDate(clock);
    const context = await getContext(current, { type: "acceptRecovery", proposal });
    const validation = validateAgainstTrip(
      validate,
      current,
      proposal.proposedItinerary,
      context,
      current.budget.actualSpent
    );
    if (!validation.isFeasible) {
      throw new ConflictServiceError(
        "Recovery proposal is no longer feasible",
        "INVALID_PROPOSAL_STATUS",
        { proposalId, validation }
      );
    }
    if (!preservesCompletedAndFixed(current.itinerary, proposal.proposedItinerary)) {
      throw new ConflictServiceError(
        "Recovery proposal modifies a completed activity or fixed commitment",
        "INVALID_PROPOSAL_STATUS",
        { proposalId }
      );
    }
    const budget = calculateTripBudget({
      totalBudget: current.preferences.totalBudget,
      actualSpent: current.budget.actualSpent,
      itinerary: proposal.proposedItinerary,
    });
    const proposals = current.recoveryProposals.map((item) => {
      if (item.proposalId === proposalId) {
        return { ...item, status: "accepted", decidedAt };
      }
      if (item.status === "pending") {
        return { ...item, status: "superseded", decidedAt };
      }
      return item;
    });
    const nextValidation = {
      ...validation,
      warnings: validation.warnings ?? [],
    };
    const status = tripStatus(proposal.proposedItinerary, nextValidation);
    const event = historyEvent(
      idGenerator,
      "recovery_accepted",
      current.version,
      current.version + 1,
      proposalId,
      { changes: proposal.changes },
      decidedAt
    );
    return conditionalUpdate({
      tripId,
      filter: {
        recoveryProposals: {
          $elemMatch: {
            proposalId,
            status: "pending",
            baseVersion: expectedVersion,
            isFeasible: true,
          },
        },
      },
      set: {
        itinerary: proposal.proposedItinerary,
        budget,
        validation: nextValidation,
        status,
        recoveryProposals: proposals,
      },
      historyEvent: event,
      incrementVersion: true,
    }, expectedVersion, {
      code: "INVALID_PROPOSAL_STATUS",
      message: "Recovery proposal was already decided or superseded",
      details: { proposalId },
    });
  }

  async function rejectRecovery(input) {
    assertServiceInput(input, "recovery rejection");
    const { tripId, proposalId, expectedVersion } = input;
    validateTripId(tripId);
    validateProposalIdentifiers(proposalId, expectedVersion);
    const current = await getRequiredTrip(tripId);
    assertExpectedVersion(current, expectedVersion);
    const proposal = getProposal(current, proposalId);
    if (proposal.status !== "pending" || proposal.baseVersion !== current.version) {
      throw new ConflictServiceError(
        "Recovery proposal is not pending for the current trip version",
        "INVALID_PROPOSAL_STATUS",
        { proposalId, status: proposal.status, baseVersion: proposal.baseVersion }
      );
    }
    const decidedAt = nowDate(clock);
    const context = await getContext(current, { type: "rejectRecovery", proposal });
    const validation = validateAgainstTrip(
      validate,
      current,
      current.itinerary,
      context,
      current.budget.actualSpent
    );
    const proposals = current.recoveryProposals.map((item) =>
      item.proposalId === proposalId
        ? { ...item, status: "rejected", decidedAt }
        : item
    );
    const event = historyEvent(
      idGenerator,
      "recovery_rejected",
      current.version,
      current.version,
      proposalId,
      {},
      decidedAt
    );
    return conditionalUpdate({
      tripId,
      filter: {
        recoveryProposals: {
          $elemMatch: {
            proposalId,
            status: "pending",
            baseVersion: expectedVersion,
          },
        },
      },
      set: {
        recoveryProposals: proposals,
        validation,
        status: tripStatus(current.itinerary, validation),
      },
      historyEvent: event,
    }, expectedVersion, {
      code: "INVALID_PROPOSAL_STATUS",
      message: "Recovery proposal was already decided or superseded",
      details: { proposalId },
    });
  }

  return {
    createTrip,
    getTrip,
    completeActivity,
    applyDisruption,
    retryRecovery,
    acceptRecovery,
    rejectRecovery,
  };
}

const defaultTripService = createTripService();

export const createTrip = (...args) => defaultTripService.createTrip(...args);
export const getTrip = (...args) => defaultTripService.getTrip(...args);
export const completeActivity = (...args) => defaultTripService.completeActivity(...args);
export const applyDisruption = (...args) => defaultTripService.applyDisruption(...args);
export const retryRecovery = (...args) => defaultTripService.retryRecovery(...args);
export const acceptRecovery = (...args) => defaultTripService.acceptRecovery(...args);
export const rejectRecovery = (...args) => defaultTripService.rejectRecovery(...args);
