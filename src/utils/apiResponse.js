/**
 * DropLive Backend — Response Envelope Helpers
 * ============================================
 *
 * Every API response (success or error) shares one JSON shape so clients
 * can parse the payload predictably:
 *
 *   Success → { success: true,  message, data }
 *   Error   → { success: false, message, data: null, code, details }
 *
 * `details` is intentionally suppressed (null) for 5xx responses to avoid
 * leaking internal implementation information.
 *
 * @module utils/apiResponse
 */

/**
 * Sends a success response with the standard envelope.
 *
 * @param {import("express").Response} res      - Express response object
 * @param {number} statusCode                   - HTTP status (200 / 201)
 * @param {string} message                      - human-readable confirmation
 * @param {*}      data                         - payload returned to the client
 * @returns {import("express").Response}
 */
export function sendSuccess(res, statusCode, message, data) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

/**
 * Sends an error response with the standard envelope.
 *
 * @param {import("express").Response} res   - Express response object
 * @param {number} statusCode                - HTTP status code
 * @param {string} message                   - human-readable explanation
 * @param {string|null} [code]               - stable machine-readable error code
 * @param {*} [details]                      - extra context; forced to null for 5xx
 * @returns {import("express").Response}
 */
export function sendError(res, statusCode, message, code, details) {
  return res.status(statusCode).json({
    success: false,
    message,
    data: null,
    code: code || null,
    details: statusCode < 500 ? details ?? null : null,
  });
}
