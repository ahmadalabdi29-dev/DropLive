/**
 * DropLive Backend — Integration Controller
 * =========================================
 *
 * Exposes the external quote provider over HTTP:
 *
 *   GET /api/integrations/quote → 200 { quote, author }
 *
 * Provider failures are translated into gateway responses instead of 500s:
 *   - `QUOTE_API_TIMEOUT`          → 504 Gateway Timeout
 *   - `QUOTE_API_UNAVAILABLE`      → 502 Bad Gateway
 *   - `QUOTE_API_INVALID_RESPONSE` → 502 Bad Gateway
 * Any other error is re-thrown and handled by the global error handler.
 *
 * @module controllers/integrationController
 */

import { StatusCodes } from "http-status-codes";
import integrationService from "../services/integrationService.js";
import { sendError, sendSuccess } from "../utils/apiResponse.js";
import asyncHandler from "../middlewares/asyncHandler.js";

/** Quote-provider codes that map to a gateway status instead of a 500. */
const QUOTE_API_ERROR_CODES = new Set([
  "QUOTE_API_TIMEOUT",
  "QUOTE_API_UNAVAILABLE",
  "QUOTE_API_INVALID_RESPONSE",
]);

export class IntegrationController {
  /** @param {{integrationService?: *}} [services] - injectable dependency for tests */
  constructor(services = {}) {
    this.integrationService = services.integrationService || integrationService;
  }

  /**
   * GET /api/integrations/quote — returns one normalized inspirational quote.
   *
   * @param {import("express").Request} _req
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with the quote, or
   *          502/504 when the upstream provider fails
   */
  getQuote = asyncHandler(async (req, res) => {
    try {
      const quote = await this.integrationService.getInspirationalQuote();

      return sendSuccess(
        res,
        StatusCodes.OK,
        "Quote retrieved successfully.",
        quote
      );
    } catch (error) {
      // Known provider failures → gateway status; anything else propagates
      // to the global error handler.
      if (QUOTE_API_ERROR_CODES.has(error?.code)) {
        const statusCode = error.code === "QUOTE_API_TIMEOUT"
          ? StatusCodes.GATEWAY_TIMEOUT
          : StatusCodes.BAD_GATEWAY;

        return sendError(
          res,
          statusCode,
          "The quote provider is currently unavailable.",
          error.code
        );
      }

      throw error;
    }
  });
}

export default IntegrationController;
