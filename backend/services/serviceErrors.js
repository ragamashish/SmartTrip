export class ServiceError extends Error {
  constructor(message, { statusCode = 500, code = "INTERNAL_SERVER_ERROR", details = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationServiceError extends ServiceError {
  constructor(message, details = null) {
    super(message, { statusCode: 400, code: "VALIDATION_ERROR", details });
  }
}

export class NotFoundServiceError extends ServiceError {
  constructor(resource, code, identifier) {
    super(`${resource} was not found`, {
      statusCode: 404,
      code,
      details: { [identifier.key]: identifier.value },
    });
  }
}

export class ConflictServiceError extends ServiceError {
  constructor(message, code = "INVALID_TRIP_STATE", details = null) {
    super(message, { statusCode: 409, code, details });
  }
}

export class VersionConflictServiceError extends ConflictServiceError {
  constructor(expectedVersion, currentVersion) {
    super("Trip state has changed", "VERSION_CONFLICT", {
      expectedVersion,
      currentVersion,
    });
  }
}

export class UnprocessableServiceError extends ServiceError {
  constructor(message, code, details = null) {
    super(message, { statusCode: 422, code, details });
  }
}

export class DependencyUnavailableServiceError extends ServiceError {
  constructor(message, details = null, cause) {
    super(message, {
      statusCode: 503,
      code: "DEPENDENCY_UNAVAILABLE",
      details,
      cause,
    });
  }
}

export class DatabaseUnavailableServiceError extends ServiceError {
  constructor(cause) {
    super("The trip database is temporarily unavailable", {
      statusCode: 503,
      code: "DATABASE_UNAVAILABLE",
      cause,
    });
  }
}
