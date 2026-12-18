/**
 * DropLive Backend — 404 Not-Found Middleware
 * ===========================================
 *
 * Terminal middleware for unmatched routes. Forwards a structured
 * `ApiError` (404 / `ROUTE_NOT_FOUND`) to the global error handler so the
 * response uses the project-wide error envelope.
 *
 * @module middlewares/notFound
 */

import ApiError from "../utils/ApiError.js";

/**
 * @param {import("express").Request} _req  - unused
 * @param {import("express").Response} _res - unused
 * @param {import("express").NextFunction} next - forwards the 404 ApiError
 * @returns {void}
 */
export function notFound(_req, _res, next) {
  return next(ApiError.notFound("Route not found.", "ROUTE_NOT_FOUND"));
}

export default notFound;
