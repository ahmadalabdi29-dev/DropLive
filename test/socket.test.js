import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { test, before, after, afterEach } from "node:test";
import { io as connectClient } from "socket.io-client";

process.env.SOCKET_CORS_ORIGIN = process.env.SOCKET_CORS_ORIGIN || "http://localhost:3000";

const [{ default: socketService }, { initializeSocket }, { ItemController }] =
  await Promise.all([
    import("../src/services/socketService.js"),
    import("../src/config/socket.js"),
    import("../src/controllers/itemController.js"),
  ]);

let httpServer = null;
let io = null;
let baseUrl = null;
const openClients = [];

before(async () => {
  httpServer = createServer();
  io = initializeSocket(httpServer);
  socketService.configure(io);
  httpServer.listen(0, "127.0.0.1");
  await once(httpServer, "listening");
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

afterEach(async () => {
  const clients = openClients.splice(0);
  await Promise.all(clients.map((client) => disconnectClient(client)));
  await waitFor(() => socketService.getOnlineUserCount() === 0);
});

after(async () => {
  for (const client of openClients) {
    client.disconnect();
  }

  await new Promise((resolve) => {
    io.close(() => resolve());
  });

  if (httpServer.listening) {
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
  }
});

function createClient() {
  const client = connectClient(baseUrl, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });
  openClients.push(client);
  return client;
}

function collectEvents(client, event, count, timeoutMs = 3000) {
  const received = [];

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(
        new Error(`Timed out waiting for ${count} "${event}" event(s); got ${received.length}`)
      );
    }, timeoutMs);

    function onEvent(payload) {
      received.push(payload);
      if (received.length >= count) {
        clearTimeout(timer);
        client.off(event, onEvent);
        resolve(received);
      }
    }

    client.on(event, onEvent);
  });
}

function expectNoEvent(client, event, windowMs = 400) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      resolve();
    }, windowMs);

    function onEvent(payload) {
      clearTimeout(timer);
      client.off(event, onEvent);
      reject(new Error(`Unexpected "${event}" event: ${JSON.stringify(payload)}`));
    }

    client.on(event, onEvent);
  });
}

function disconnectClient(client) {
  return new Promise((resolve) => {
    if (!client.connected) {
      client.disconnect();
      resolve();
      return;
    }

    client.once("disconnect", () => resolve());
    client.disconnect();
  });
}

function waitFor(predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
        return;
      }

      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for condition"));
      }
    }, 25);
  });
}

async function connectAndWaitForCount(client, expectedCount) {
  const countPromise = collectEvents(client, "online_users", 1);
  await once(client, "connect");
  const [payload] = await countPromise;
  assert.equal(typeof payload.count, "number");
  assert.equal(payload.count, expectedCount);
  return payload;
}

function createItemController({ model, cloudinaryService }) {
  const socketEvents = { created: [], updated: [], deleted: [] };

  const controller = new ItemController({
    itemModel: model,
    cloudinaryService,
    integrationService: {
      async getInspirationalQuote() {
        return { quote: "Broadcast widely.", author: "DropLive" };
      },
      async sendUploadNotification() {},
    },
    socketService: {
      broadcastItemCreated(item) {
        socketEvents.created.push(item);
        socketService.broadcastItemCreated(item);
      },
      broadcastItemUpdated(item) {
        socketEvents.updated.push(item);
        socketService.broadcastItemUpdated(item);
      },
      broadcastItemDeleted(id) {
        socketEvents.deleted.push(id);
        socketService.broadcastItemDeleted(id);
      },
    },
  });

  return { controller, socketEvents };
}

function createResponseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(controller, method, request) {
  const response = createResponseRecorder();
  let forwardedError = null;
  await controller[method](request, response, (error) => {
    forwardedError = error;
  });
  return { response, error: forwardedError };
}

const itemId = "653000000000000000000010";

function createFakes() {
  const record = {
    _id: itemId,
    title: "Socket test item",
    description: "Broadcast test.",
    fileUrl: "https://res.cloudinary.com/test/socket.png",
    publicId: `DropLive/${randomUUID()}`,
    fileType: "image/png",
    fileResourceType: "image",
    fileName: "socket.png",
    fileSize: 1024,
    extraData: { quote: "Broadcast widely.", author: "DropLive" },
  };

  const model = {
    async create(data) {
      Object.assign(record, data);
      return record;
    },
    async findById() {
      return { ...record };
    },
    async findByIdAndUpdate(_id, updateData) {
      Object.assign(record, updateData);
      return { ...record };
    },
    async findByIdAndDelete() {
      return { ...record };
    },
  };

  const cloudinaryService = {
    async uploadBuffer() {
      return {
        secureUrl: `https://res.cloudinary.com/test/${randomUUID()}.png`,
        publicId: `DropLive/${randomUUID()}`,
        resourceType: "image",
      };
    },
    async deleteAsset() {
      return { result: "ok" };
    },
    getDownloadUrl(secureUrl) {
      return secureUrl;
    },
  };

  return { model, cloudinaryService, record };
}

test("online_users counts simultaneous connections and updates on disconnect", async () => {
  const clientA = createClient();
  await connectAndWaitForCount(clientA, 1);

  const clientB = createClient();
  const [payloadA, payloadB] = await Promise.all([
    collectEvents(clientA, "online_users", 1),
    connectAndWaitForCount(clientB, 2),
  ]);
  assert.equal(payloadA[0].count, 2);
  assert.equal(payloadB.count, 2);

  const disconnectPromise = collectEvents(clientA, "online_users", 1);
  clientB.disconnect();
  const [afterDisconnect] = await disconnectPromise;
  assert.equal(afterDisconnect.count, 1);

  await disconnectClient(clientA);
  await waitFor(() => socketService.getOnlineUserCount() === 0);
});

test("item_created, item_updated and item_deleted reach every connected client", async () => {
  const clientA = createClient();
  await connectAndWaitForCount(clientA, 1);
  const clientB = createClient();
  await connectAndWaitForCount(clientB, 2);

  const { model, cloudinaryService } = createFakes();
  const { controller, socketEvents } = createItemController({ model, cloudinaryService });

  const createdA = collectEvents(clientA, "item_created", 1);
  const createdB = collectEvents(clientB, "item_created", 1);
  const createResult = await invoke(controller, "createItem", {
    body: { title: "Socket test item", description: "Broadcast test." },
    file: {
      buffer: Buffer.from("socket content"),
      originalname: "socket.png",
      mimetype: "image/png",
      size: 14,
      resourceType: "image",
    },
  });
  assert.equal(createResult.error, null);
  assert.equal(createResult.response.statusCode, 201);
  const [payloadA] = await createdA;
  const [payloadB] = await createdB;
  assert.equal(payloadA._id, payloadB._id);
  assert.equal(payloadA.title, "Socket test item");
  assert.equal(payloadA.fileUrl, createResult.response.body.data.fileUrl);
  assert.equal(socketEvents.created.length, 1);

  const updatedA = collectEvents(clientA, "item_updated", 1);
  const updatedB = collectEvents(clientB, "item_updated", 1);
  const updateResult = await invoke(controller, "updateItem", {
    params: { id: itemId },
    body: { title: "Socket test item updated" },
  });
  assert.equal(updateResult.error, null);
  const [updatePayloadA] = await updatedA;
  const [updatePayloadB] = await updatedB;
  assert.equal(updatePayloadA.title, "Socket test item updated");
  assert.equal(updatePayloadB.title, "Socket test item updated");

  const deletedA = collectEvents(clientA, "item_deleted", 1);
  const deletedB = collectEvents(clientB, "item_deleted", 1);
  const deleteResult = await invoke(controller, "deleteItem", {
    params: { id: itemId },
  });
  assert.equal(deleteResult.error, null);
  const [deletePayloadA] = await deletedA;
  const [deletePayloadB] = await deletedB;
  assert.equal(deletePayloadA.id, itemId);
  assert.equal(deletePayloadB.id, itemId);

  await Promise.all([disconnectClient(clientA), disconnectClient(clientB)]);
  await waitFor(() => socketService.getOnlineUserCount() === 0);
});

test("failed database operations never broadcast item events", async () => {
  const clientA = createClient();
  await connectAndWaitForCount(clientA, 1);

  const { cloudinaryService } = createFakes();
  const { controller } = createItemController({
    model: {
      async create() {
        throw new Error("database unavailable");
      },
    },
    cloudinaryService,
  });

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const noCreated = expectNoEvent(clientA, "item_created");
    const noUpdated = expectNoEvent(clientA, "item_updated");
    const noDeleted = expectNoEvent(clientA, "item_deleted");

    const { error } = await invoke(controller, "createItem", {
      body: { title: "Doomed item", description: "Never persisted." },
      file: {
        buffer: Buffer.from("socket content"),
        originalname: "socket.png",
        mimetype: "image/png",
        size: 14,
        resourceType: "image",
      },
    });
    assert.notEqual(error, null);

    await Promise.all([noCreated, noUpdated, noDeleted]);
  } finally {
    console.error = originalConsoleError;
  }

  await disconnectClient(clientA);
  await waitFor(() => socketService.getOnlineUserCount() === 0);
});
