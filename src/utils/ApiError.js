/**
 * DropLive Backend — Structured API Error
 * ========================================
 *
 * Domain error type used across the whole application. Carries everything
 * the global error handler needs to build a consistent response envelope:
 *
 *   - `statusCode` : HTTP status to return
 *   - `code`       : stable machine-readable error identifier
 *   - `details`    : optional field-level information (4xx only)
 *
 * Instances are marked `isOperational` so logging can distinguish expected
 * business errors from unexpected programmer errors.
 *
 * @module utils/ApiError
 */

import { StatusCodes, ReasonPhrases } from "http-status-codes";

export class ApiError extends Error {
  /**
   * @param {number} [statusCode=500] - HTTP status code
   * @param {string} [message]        - human-readable message (never leaked internals for 5xx)
   * @param {string} [code]           - stable machine-readable error code
   * @param {*}      [details]        - optional structured details (suppressed for 5xx)
   */
  constructor(
    statusCode = StatusCodes.INTERNAL_SERVER_ERROR,
    message = ReasonPhrases.INTERNAL_SERVER_ERROR,
    code = "INTERNAL_SERVER_ERROR",
    details
  ) {
    super(message);

    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;

    Error.captureStackTrace?.(this, this.constructor);
  }

  // --- Convenience factories ----------------------------------------------

  /** @returns {ApiError} 400 — malformed or invalid client input. */
  static badRequest(message = ReasonPhrases.BAD_REQUEST, code = "BAD_REQUEST", details) {
    return new ApiError(StatusCodes.BAD_REQUEST, message, code, details);
  }

  /** @returns {ApiError} 401 — missing or invalid credentials. */
  static unauthorized(message = ReasonPhrases.UNAUTHORIZED, code = "UNAUTHORIZED", details) {
    return new ApiError(StatusCodes.UNAUTHORIZED, message, code, details);
  }

  /** @returns {ApiError} 403 — authenticated but not permitted. */
  static forbidden(message = ReasonPhrases.FORBIDDEN, code = "FORBIDDEN", details) {
    return new ApiError(StatusCodes.FORBIDDEN, message, code, details);
  }

  /** @returns {ApiError} 404 — resource does not exist. */
  static notFound(message = ReasonPhrases.NOT_FOUND, code = "NOT_FOUND", details) {
    return new ApiError(StatusCodes.NOT_FOUND, message, code, details);
  }

  /** @returns {ApiError} 409 — conflicting state. */
  static conflict(message = ReasonPhrases.CONFLICT, code = "CONFLICT", details) {
    return new ApiError(StatusCodes.CONFLICT, message, code, details);
  }

  /** @returns {ApiError} 422 — semantically invalid payload. */
  static unprocessableEntity(
    message = ReasonPhrases.UNPROCESSABLE_ENTITY,
    code = "UNPROCESSABLE_ENTITY",
    details
  ) {
    return new ApiError(StatusCodes.UNPROCESSABLE_ENTITY, message, code, details);
  }

  /** @returns {ApiError} 500 — unexpected server-side failure. */
  static internal(message = ReasonPhrases.INTERNAL_SERVER_ERROR, code = "INTERNAL_SERVER_ERROR", details) {
    return new ApiError(StatusCodes.INTERNAL_SERVER_ERROR, message, code, details);
  }
}

export default ApiError;
