/**
 * DropLive Backend — Socket.IO Service
 * ====================================
 *
 * Thin event-broadcast layer over Socket.IO. Owns the registry of active
 * connections and exposes the four realtime events used by the frontend:
 *
 *   - `online_users`  → { count }     presence counter, emitted on every
 *                                    connect/disconnect
 *   - `item_created`  → item payload  new upload
 *   - `item_updated`  → item payload  edited item
 *   - `item_deleted`  → { id }        removed item
 *
 * Broadcasts are defensive: a failure is logged and swallowed so a socket
 * problem can never break an HTTP response that already succeeded.
 *
 * @module services/socketService
 */

export class SocketService {
  constructor() {
    /** @type {import("socket.io").Server|null} set during server boot. */
    this.io = null;
    /** @type {Set<string>} ids of currently connected sockets. */
    this.activeSockets = new Set();
  }

  /**
   * Binds the Socket.IO server and registers connection lifecycle handlers.
   *
   * @param {import("socket.io").Server} io - configured Socket.IO instance
   * @returns {this} the service (chainable)
   * @throws {Error} when no server instance is provided
   */
  configure(io) {
    if (!io) {
      throw new Error("A Socket.IO server instance is required");
    }

    this.io = io;

    // Track presence: register the socket, announce the new count, and
    // clean up + re-announce whenever the socket drops.
    io.on("connection", (socket) => {
      this.activeSockets.add(socket.id);
      console.log(`Socket connected: ${socket.id}`);
      this.broadcastOnlineUsers();

      socket.on("disconnect", (reason) => {
        this.activeSockets.delete(socket.id);
        console.log(`Socket disconnected: ${socket.id} (${reason})`);
        this.broadcastOnlineUsers();
      });

      socket.on("error", (error) => {
        console.error(`Socket error for ${socket.id}:`, error);
      });
    });

    this.broadcastOnlineUsers();

    return this;
  }

  /**
   * @returns {number} number of currently connected sockets
   */
  getOnlineUserCount() {
    return this.activeSockets.size;
  }

  /**
   * Emits `online_users` to every connected client.
   *
   * @returns {void}
   */
  broadcastOnlineUsers() {
    if (!this.io) {
      return;
    }

    this.io.emit("online_users", {
      count: this.getOnlineUserCount(),
    });
  }

  /**
   * Emits `item_created` with the full item payload.
   *
   * @param {object} item - formatted item returned by the API
   * @returns {void}
   */
  broadcastItemCreated(item) {
    if (!this.io) {
      console.error("Socket.IO service is not configured: item_created was not broadcast");
      return;
    }

    try {
      this.io.emit("item_created", item);
    } catch (error) {
      console.error("Failed to broadcast item_created:", error);
    }
  }

  /**
   * Emits `item_deleted` with the id of the removed item.
   *
   * @param {string|import("mongoose").Types.ObjectId} itemId
   * @returns {void}
   */
  broadcastItemDeleted(itemId) {
    if (!this.io) {
      console.error("Socket.IO service is not configured: item_deleted was not broadcast");
      return;
    }

    try {
      this.io.emit("item_deleted", {
        id: String(itemId),
      });
    } catch (error) {
      console.error("Failed to broadcast item_deleted:", error);
    }
  }

  /**
   * Emits `item_updated` with the fresh item payload.
   *
   * @param {object} item - updated item returned by the API
   * @returns {void}
   */
  broadcastItemUpdated(item) {
    if (!this.io) {
      console.error("Socket.IO service is not configured: item_updated was not broadcast");
      return;
    }

    try {
      this.io.emit("item_updated", item);
    } catch (error) {
      console.error("Failed to broadcast item_updated:", error);
    }
  }
}

export default new SocketService();
