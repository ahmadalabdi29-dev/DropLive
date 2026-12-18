/**
 * DropLive Backend — Global Error Handler
 * =======================================
 *
 * Terminal Express error middleware. Translates any thrown value into the
 * project-wide error envelope via `sendError`, mapping well-known error
 * types (ApiError, Mongoose validation/cast, Multer, Cloudinary, malformed
 * JSON) to their correct status, message and stable `code`.
 *
 * Security rules enforced here:
 *   - 5xx responses log the failure server-side but never expose internals;
 *     `details` is always suppressed for 5xx.
 *   - unknown errors fall back to a generic 500 (`INTERNAL_SERVER_ERROR`).
 *
 * @module middlewares/errorHandler
 */

import { StatusCodes } from "http-status-codes";
import mongoose from "mongoose";
import multer from "multer";
import ApiError from "../utils/ApiError.js";
import { sendError } from "../utils/apiResponse.js";

/**
 * Maps a caught error onto `{ statusCode, message, code, details }`.
 *
 * Order matters: specific framework errors are matched before the generic
 * 4xx passthrough and the final 500 fallback.
 *
 * @param {*} error - any value thrown inside a route or middleware
 * @returns {{statusCode: number, message: string, code: string|null, details?: *}}
 */
function getErrorResponse(error) {
  // Application error carrying its own status/code/details.
  if (error instanceof ApiError) {
    return {
      statusCode: error.statusCode,
      message: error.message,
      code: error.code,
      details: error.details,
    };
  }

  // Mongoose schema validation failures (400).
  if (error instanceof mongoose.Error.ValidationError) {
    return {
      statusCode: StatusCodes.BAD_REQUEST,
      message: "Invalid request data.",
      code: "VALIDATION_ERROR",
    };
  }

  // Mongoose cast errors — malformed ObjectId, wrong type, etc. (400).
  if (error instanceof mongoose.Error.CastError) {
    return {
      statusCode: StatusCodes.BAD_REQUEST,
      message: "Invalid MongoDB identifier.",
      code: "INVALID_MONGO_IDENTIFIER",
    };
  }

  // Multer upload failures — size limit, extra files, wrong field name.
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return {
        statusCode: StatusCodes.REQUEST_TOO_LONG,
        message: "File size cannot exceed 5 MB.",
        code: "FILE_TOO_LARGE",
      };
    }

    if (error.code === "LIMIT_FILE_COUNT") {
      return {
        statusCode: StatusCodes.BAD_REQUEST,
        message: "Only one file may be uploaded.",
        code: "TOO_MANY_FILES",
      };
    }

    if (error.code === "LIMIT_UNEXPECTED_FILE") {
      return {
        statusCode: StatusCodes.BAD_REQUEST,
        message: 'The upload field must be named "file".',
        code: "UNEXPECTED_UPLOAD_FIELD",
      };
    }

    return {
      statusCode: StatusCodes.BAD_REQUEST,
      message: "The uploaded file could not be processed.",
      code: "UPLOAD_ERROR",
    };
  }

  // Cloudinary SDK/service failure → 502, message kept generic.
  if (error?.name === "CloudinaryServiceError") {
    return {
      statusCode: StatusCodes.BAD_GATEWAY,
      message: "File storage service is unavailable.",
      code: "CLOUDINARY_SERVICE_UNAVAILABLE",
    };
  }

  // body-parser failed to parse the request payload (400).
  if (error?.type === "entity.parse.failed") {
    return {
      statusCode: StatusCodes.BAD_REQUEST,
      message: "Request body contains invalid JSON.",
      code: "INVALID_JSON",
    };
  }

  // Generic 4xx errors that already carry a status and a message.
  if (
    Number.isInteger(error?.statusCode) &&
    error.statusCode >= StatusCodes.BAD_REQUEST &&
    error.statusCode < StatusCodes.INTERNAL_SERVER_ERROR &&
    typeof error.message === "string"
  ) {
    return {
      statusCode: error.statusCode,
      message: error.message,
      code: typeof error.code === "string" ? error.code : null,
      details: error.details,
    };
  }

  // Anything else is an unexpected failure: never expose its internals.
  return {
    statusCode: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Internal server error.",
    code: "INTERNAL_SERVER_ERROR",
  };
}

/**
 * Terminal error middleware — always registered last in `app.js`.
 *
 * @param {*} error - the thrown/rejected value
 * @param {import("express").Request}  _req  - unused
 * @param {import("express").Response} res   - response used to render the envelope
 * @param {import("express").NextFunction} next - re-throws when headers were already sent
 * @returns {import("express").Response}
 */
export function errorHandler(error, _req, res, next) {
  // A response is already in flight: delegate to Express' default handler.
  if (res.headersSent) {
    return next(error);
  }

  const { statusCode, message, code, details } = getErrorResponse(error);

  // Server-side diagnostics for 5xx; the client only sees the generic envelope.
  if (statusCode >= StatusCodes.INTERNAL_SERVER_ERROR) {
    console.error("Request failed.", {
      name: error?.name || "Error",
      code: error?.code || "INTERNAL_SERVER_ERROR",
    });
  }

  return sendError(res, statusCode, message, code, details);
}

export default errorHandler;
