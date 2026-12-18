/**
 * DropLive Backend — Application Entry Point
 * ==========================================
 *
 * Boots the production server by:
 *   1. Loading and validating all required environment variables.
 *   2. Establishing the MongoDB connection.
 *   3. Creating the HTTP server and attaching Socket.IO.
 *   4. Registering graceful shutdown handlers (SIGINT / SIGTERM) that
 *      close the socket layer, the HTTP server, and the database in order.
 *
 * Run with:  npm start   (production)  |  npm run dev  (nodemon)
 *
 * @module server
 */

import "dotenv/config";
import http from "http";
import app from "./src/app.js";
import { connectDatabase, disconnectDatabase } from "./src/config/db.js";
import { initializeSocket } from "./src/config/socket.js";
import { validateEnvironment } from "./src/config/validateEnv.js";
import socketService from "./src/services/socketService.js";

/**
 * Validates the environment, connects to MongoDB, wires Socket.IO onto a
 * fresh HTTP server and starts listening on the configured port.
 *
 * Startup failures exit the process with code 1 so that process managers
 * (PM2, Docker, systemd) can detect and restart the service.
 *
 * @returns {Promise<import("http").Server>} the listening HTTP server
 */
async function startServer() {
  validateEnvironment();
  const port = Number(process.env.PORT);

  await connectDatabase();

  const httpServer = http.createServer(app);
  const io = initializeSocket(httpServer);
  socketService.configure(io);

  let isListening = false;

  httpServer.on("error", (error) => {
    if (!isListening) {
      console.error(`Server startup failed: ${error.message}`);
      process.exit(1);
    }

    console.error("HTTP server error:", error);
  });

  httpServer.listen(port, () => {
    isListening = true;
    console.log(`HTTP and Socket.IO server running on port ${port}`);
  });

  /**
   * Graceful shutdown: closes Socket.IO, then the HTTP server, then the
   * database connection, before terminating the process.
   *
   * @param {string} signal - the OS signal that triggered the shutdown
   * @returns {Promise<void>}
   */
  const shutdown = async (signal) => {
    console.log(`${signal} received. Shutting down gracefully.`);

    await new Promise((resolve) => {
      io.close(resolve);
    });

    await new Promise((resolve) => {
      httpServer.close(resolve);
    });

    await disconnectDatabase();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  return httpServer;
}

// Unhandled startup rejection: log and exit non-zero.
startServer().catch((error) => {
  console.error("Server startup failed:", error);
  process.exit(1);
});
