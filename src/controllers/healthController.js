/**
 * DropLive Backend — Health Check Controller
 * ==========================================
 *
 * `GET /api/health` — lightweight readiness probe reporting the runtime
 * environment and the live MongoDB connection state. Used by load
 * balancers, uptime monitors and the frontend to detect backend outages.
 *
 * @module controllers/healthController
 */

import { StatusCodes } from "http-status-codes";
import mongoose from "mongoose";
import { sendSuccess } from "../utils/apiResponse.js";
import asyncHandler from "../middlewares/asyncHandler.js";

/** Maps Mongoose `readyState` codes to human-readable statuses. */
const DATABASE_STATES = new Map([
  [0, "disconnected"],
  [1, "connected"],
  [2, "connecting"],
  [3, "disconnecting"],
]);

export class HealthController {
  /**
   * GET /api/health — reports status, environment and database state.
   * Always returns 200 when the process is alive; the `database.status`
   * field tells the caller whether the connection is usable.
   *
   * @param {import("express").Request} _req
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with the health payload
   */
  getHealth = asyncHandler(async (_req, res) => {
    const databaseState = mongoose.connection.readyState;

    return sendSuccess(
      res,
      StatusCodes.OK,
      "Health check completed.",
      {
        status: "ok",
        environment: process.env.NODE_ENV || "unknown",
        database: {
          connected: databaseState === 1,
          status: DATABASE_STATES.get(databaseState) || "unknown",
        },
      }
    );
  });
}

export default HealthController;
