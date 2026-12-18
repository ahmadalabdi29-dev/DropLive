/**
 * DropLive Backend — Socket.IO Server Initialization
 * ==================================================
 *
 * Creates the Socket.IO server attached to the HTTP server with the same
 * origin allow-list used by the Express CORS middleware, keeping the
 * HTTP and realtime security policies consistent.
 *
 * @module config/socket
 */

import { Server } from "socket.io";
import { getAllowedOrigins } from "./allowedOrigins.js";

/**
 * Instantiates and configures the Socket.IO server.
 *
 * @param {import("http").Server} httpServer - the underlying HTTP server
 * @returns {import("socket.io").Server} the configured Socket.IO server
 * @throws {Error} when `httpServer` is not provided
 */
export function initializeSocket(httpServer) {
  if (!httpServer) {
    throw new Error("An HTTP server is required to initialize Socket.IO");
  }

  const allowedOrigins = getAllowedOrigins();

  const io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins.length > 0 ? allowedOrigins : false,
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  // Surface engine-level handshake failures (blocked origin, transport
  // errors) in the server log instead of failing silently.
  io.engine.on("connection_error", (error) => {
    console.error("Socket.IO connection error:", error.message);
  });

  return io;
}

export default initializeSocket;
