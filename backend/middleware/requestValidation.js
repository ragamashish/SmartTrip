import { ValidationServiceError } from "../services/serviceErrors.js";

export function requireObjectBody(body, name = "request body") {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationServiceError(`${name} must be a JSON object`);
  }
  return body;
}

export function requireAllowedKeys(value, allowed, name = "request") {
  const unexpected = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unexpected.length > 0) {
    throw new ValidationServiceError(`${name} contains unsupported fields`, {
      fields: unexpected,
    });
  }
}

export function requireKeys(value, required, name = "request") {
  const missing = required.filter((key) => !Object.hasOwn(value, key));
  if (missing.length > 0) {
    throw new ValidationServiceError(`${name} is missing required fields`, {
      fields: missing,
    });
  }
}
