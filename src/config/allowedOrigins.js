/**
 * DropLive Backend — Allowed Origins Parser
 * =========================================
 *
 * Parses the comma-separated `SOCKET_CORS_ORIGIN` environment variable into
 * a clean array of origins used by both the Express CORS middleware and the
 * Socket.IO CORS configuration.
 *
 * @module config/allowedOrigins
 */

/**
 * Splits a comma-separated origin list into a normalized string array.
 * Empty entries and surrounding whitespace are removed.
 *
 * @param {string} [configuredOrigins=process.env.SOCKET_CORS_ORIGIN] - raw origin list
 * @returns {string[]} array of allowed origins (`[]` when nothing is configured)
 */
export function getAllowedOrigins(configuredOrigins = process.env.SOCKET_CORS_ORIGIN) {

  if (!configuredOrigins) {
    return [];
  }

  return configuredOrigins
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}
