/**
 * DropLive Backend — MongoDB Connection Manager
 * =============================================
 *
 * Wraps Mongoose connection lifecycle with logging hooks so connection
 * problems are visible in server logs without crashing the process.
 *
 * @module config/db
 */

import mongoose from "mongoose";

/**
 * Opens a Mongoose connection to the given URI (defaults to `MONGODB_URI`).
 *
 * Side effects:
 *   - enables `strictQuery` for predictable filtering
 *   - registers `error` and `disconnected` listeners for logging
 *
 * @param {string} [uri=process.env.MONGODB_URI] - MongoDB connection string
 * @returns {Promise<import("mongoose").Connection>} the active connection
 * @throws {Error} when no URI is provided or the connection fails
 */
export async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error("MONGODB_URI is required");
  }

  mongoose.set("strictQuery", true);

  mongoose.connection.on("error", (error) => {
    console.error("MongoDB connection error:", error.message);
  });

  mongoose.connection.on("disconnected", () => {
    console.warn("MongoDB disconnected.");
  });

  await mongoose.connect(uri);

  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);

  return mongoose.connection;
}

/**
 * Closes the active Mongoose connection gracefully.
 *
 * @returns {Promise<void>}
 */
export async function disconnectDatabase() {
  await mongoose.disconnect();
}
