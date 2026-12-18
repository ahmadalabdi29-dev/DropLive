import "dotenv/config";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { test, before, after } from "node:test";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test_placeholder";

const [{ default: app }, { default: Item }, { ItemController }, { default: ApiError }] =
  await Promise.all([
    import("../src/app.js"),
    import("../src/models/Item.js"),
    import("../src/controllers/itemController.js"),
    import("../src/utils/ApiError.js"),
  ]);

const databaseModule = await import("../src/config/db.js");
const { connectDatabase, disconnectDatabase } = databaseModule;

const trackedPublicIds = [];

before(async () => {
  await connectDatabase();
});

after(async () => {
  if (trackedPublicIds.length > 0) {
    await Item.deleteMany({ publicId: { $in: trackedPublicIds } });
  }

  await disconnectDatabase();
});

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

function captureError() {
  const state = { error: null };
  state.next = (error) => {
    state.error = error;
  };
  return state;
}

async function invoke(controller, method, request) {
  const response = createResponseRecorder();
  const captured = captureError();
  await controller[method](request, response, captured.next);
  return { response, error: captured.error };
}

function createCloudinaryStub(overrides = {}) {
  const calls = { uploadBuffer: [], deleteAsset: [] };
  return {
    calls,
    async uploadBuffer(buffer, originalName, resourceType) {
      calls.uploadBuffer.push({ buffer, originalName, resourceType });
      if (overrides.uploadBuffer) {
        throw overrides.uploadBuffer;
      }
      return {
        secureUrl: `https://res.cloudinary.com/test/${randomUUID()}.png`,
        publicId: `DropLive/${randomUUID()}`,
        resourceType: resourceType || "image",
      };
    },
    async deleteAsset(publicId, resourceType) {
      calls.deleteAsset.push({ publicId, resourceType });
      if (overrides.deleteAsset) {
        throw overrides.deleteAsset;
      }
      return { result: "ok" };
    },
    getDownloadUrl(secureUrl) {
      return secureUrl;
    },
  };
}

function createSocketStub() {
  const events = { item_created: [], item_updated: [], item_deleted: [] };
  return {
    events,
    broadcastItemCreated(item) {
      events.item_created.push(item);
    },
    broadcastItemUpdated(item) {
      events.item_updated.push(item);
    },
    broadcastItemDeleted(id) {
      events.item_deleted.push(id);
    },
  };
}

function createUploadRequest(overrides = {}) {
  return {
    body: {
      title: "CRUD test upload",
      description: "Exercising CRUD behaviour.",
      ...overrides.body,
    },
    file: "file" in overrides ? overrides.file : {
      buffer: Buffer.from("fake image content"),
      originalname: "crud-test.png",
      mimetype: "image/png",
      size: 19,
      resourceType: "image",
    },
  };
}

async function seedItem(overrides = {}) {
  const publicId = `crud-tests/${randomUUID()}`;
  trackedPublicIds.push(publicId);

  const item = await Item.create({
    title: "Seeded item",
    description: "Seeded for CRUD tests.",
    fileUrl: `https://res.cloudinary.com/test/${randomUUID()}.png`,
    publicId,
    fileType: "image/png",
    fileResourceType: "image",
    fileName: "seeded.png",
    fileSize: 1024,
    extraData: {},
    ...overrides,
  });

  return item;
}

test("GET /api/items/:id returns the stored item", async () => {
  const item = await seedItem();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const response = await fetch(`${baseUrl}/api/items/${item._id}`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data._id, String(item._id));
    assert.equal(body.data.title, "Seeded item");
    assert.equal(body.data.publicId, item.publicId);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("GET /api/items/:id rejects invalid IDs and missing items", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const invalidResponse = await fetch(`${baseUrl}/api/items/not-an-id`);
    const invalidBody = await invalidResponse.json();
    assert.equal(invalidResponse.status, 400);
    assert.equal(invalidBody.code, "INVALID_ITEM_ID");

    const missingId = "653000000000000000000000";
    const missingResponse = await fetch(`${baseUrl}/api/items/${missingId}`);
    const missingBody = await missingResponse.json();
    assert.equal(missingResponse.status, 404);
    assert.equal(missingBody.code, "ITEM_NOT_FOUND");
    assert.equal(missingBody.message, "Item not found.");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("GET /api/items returns newest items first with a matching count", async () => {
  const older = await seedItem({ title: "Older seeded item" });
  const newer = await seedItem({ title: "Newer seeded item" });
  await Item.updateOne({ _id: older._id }, { $set: { createdAt: new Date(0) } });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const response = await fetch(`${baseUrl}/api/items`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.count, body.data.items.length);
    assert.ok(body.data.count >= 2);

    const returnedIds = body.data.items.map((item) => item._id);
    assert.ok(returnedIds.indexOf(String(newer._id)) < returnedIds.indexOf(String(older._id)));

    for (let index = 1; index < body.data.items.length; index += 1) {
      assert.ok(
        body.data.items[index - 1].createdAt >= body.data.items[index].createdAt
      );
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("createItem validates the title and the file before touching Cloudinary", async () => {
  const cloudinaryService = createCloudinaryStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService: createSocketStub(),
  });

  const missingTitle = await invoke(controller, "createItem", createUploadRequest({
    body: { title: "   " },
  }));
  assert.ok(missingTitle.error instanceof ApiError);
  assert.equal(missingTitle.error.statusCode, 400);
  assert.equal(missingTitle.error.code, "TITLE_REQUIRED");
  assert.equal(missingTitle.response.statusCode, null);

  const missingFile = await invoke(controller, "createItem", createUploadRequest({
    file: undefined,
  }));
  assert.ok(missingFile.error instanceof ApiError);
  assert.equal(missingFile.error.code, "FILE_REQUIRED");

  assert.equal(cloudinaryService.calls.uploadBuffer.length, 0);
});

test("createItem returns 201, broadcasts item_created and persists metadata", async () => {
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: {
      async getInspirationalQuote() {
        return { quote: "Persist and shine.", author: "DropLive" };
      },
      async sendUploadNotification() {},
    },
    socketService,
  });

  const { response, error } = await invoke(controller, "createItem", createUploadRequest());
  assert.equal(error, null);
  assert.equal(response.statusCode, 201);
  trackedPublicIds.push(response.body.data.publicId);

  assert.equal(response.body.data.title, "CRUD test upload");
  assert.deepEqual(response.body.data.extraData, {
    quote: "Persist and shine.",
    author: "DropLive",
  });
  assert.equal(cloudinaryService.calls.uploadBuffer.length, 1);
  assert.equal(socketService.events.item_created.length, 1);
  assert.equal(socketService.events.item_created[0]._id, response.body.data._id);
  assert.equal(
    socketService.events.item_created[0].fileUrl,
    response.body.data.fileUrl
  );

  const storedItem = await Item.findById(response.body.data._id).lean();
  assert.equal(storedItem.publicId, response.body.data.publicId);
});

test("createItem cleans up the Cloudinary asset when the database fails", async () => {
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: {
      async create() {
        throw new Error("database unavailable");
      },
    },
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const { error } = await invoke(controller, "createItem", createUploadRequest());

    assert.ok(error instanceof ApiError);
    assert.equal(error.statusCode, 500);
    assert.equal(error.code, "ITEM_CREATE_FAILED");
    assert.equal(cloudinaryService.calls.uploadBuffer.length, 1);
    assert.equal(cloudinaryService.calls.deleteAsset.length, 1);
    assert.equal(socketService.events.item_created.length, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test("updateItem changes metadata while preserving the stored file", async () => {
  const item = await seedItem();
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const request = {
    body: { title: "Updated title", description: "Updated description." },
  };
  const { response, error } = await invoke(controller, "updateItem", {
    ...request,
    params: { id: String(item._id) },
  });

  assert.equal(error, null);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.title, "Updated title");
  assert.equal(response.body.data.fileUrl, item.fileUrl);
  assert.equal(response.body.data.publicId, item.publicId);
  assert.equal(cloudinaryService.calls.uploadBuffer.length, 0);
  assert.equal(cloudinaryService.calls.deleteAsset.length, 0);
  assert.equal(socketService.events.item_updated.length, 1);

  const storedItem = await Item.findById(item._id).lean();
  assert.equal(storedItem.title, "Updated title");
  assert.equal(storedItem.publicId, item.publicId);
});

test("updateItem replaces the file and deletes the previous Cloudinary asset", async () => {
  const item = await seedItem();
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const { response, error } = await invoke(controller, "updateItem", {
    params: { id: String(item._id) },
    body: { title: "Replaced file item" },
    file: {
      buffer: Buffer.from("replacement content"),
      originalname: "replacement.png",
      mimetype: "image/png",
      size: 17,
      resourceType: "image",
    },
  });

  assert.equal(error, null);
  assert.equal(response.statusCode, 200);
  assert.notEqual(response.body.data.publicId, item.publicId);
  trackedPublicIds.push(response.body.data.publicId);

  assert.equal(cloudinaryService.calls.uploadBuffer.length, 1);
  assert.equal(cloudinaryService.calls.deleteAsset.length, 1);
  assert.equal(cloudinaryService.calls.deleteAsset[0].publicId, item.publicId);
  assert.equal(cloudinaryService.calls.deleteAsset[0].resourceType, "image");
  assert.equal(socketService.events.item_updated.length, 1);

  const storedItem = await Item.findById(item._id).lean();
  assert.equal(storedItem.publicId, response.body.data.publicId);
});

test("updateItem removes the replacement asset when the database update fails", async () => {
  const existingItem = {
    _id: "653000000000000000000001",
    title: "Existing",
    description: "",
    publicId: "DropLive/existing",
    fileResourceType: "image",
  };
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: {
      async findById() {
        return existingItem;
      },
      async findByIdAndUpdate() {
        throw new Error("database unavailable");
      },
    },
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const { error } = await invoke(controller, "updateItem", {
      params: { id: existingItem._id },
      body: { title: "Doomed update" },
      file: {
        buffer: Buffer.from("replacement content"),
        originalname: "replacement.png",
        mimetype: "image/png",
        size: 17,
        resourceType: "image",
      },
    });

    assert.ok(error instanceof ApiError);
    assert.equal(error.code, "ITEM_UPDATE_FAILED");
    assert.equal(cloudinaryService.calls.uploadBuffer.length, 1);
    assert.equal(cloudinaryService.calls.deleteAsset.length, 1);
    assert.notEqual(cloudinaryService.calls.deleteAsset[0].publicId, existingItem.publicId);
    assert.equal(socketService.events.item_updated.length, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test("deleteItem removes the Cloudinary asset, the document and broadcasts item_deleted", async () => {
  const item = await seedItem();
  const cloudinaryService = createCloudinaryStub();
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const { response, error } = await invoke(controller, "deleteItem", {
    params: { id: String(item._id) },
  });

  assert.equal(error, null);
  assert.equal(response.statusCode, 200);
  assert.equal(String(response.body.data.id), String(item._id));
  assert.equal(response.body.data.publicId, item.publicId);
  assert.equal(cloudinaryService.calls.deleteAsset.length, 1);
  assert.equal(cloudinaryService.calls.deleteAsset[0].publicId, item.publicId);
  assert.equal(cloudinaryService.calls.deleteAsset[0].resourceType, "image");
  assert.equal(socketService.events.item_deleted.length, 1);
  assert.equal(String(socketService.events.item_deleted[0]), String(item._id));

  const storedItem = await Item.findById(item._id).lean();
  assert.equal(storedItem, null);
});

test("deleteItem keeps the document when the Cloudinary deletion fails", async () => {
  const item = await seedItem();
  const cloudinaryService = createCloudinaryStub({
    deleteAsset: new Error("provider unavailable"),
  });
  const socketService = createSocketStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService,
  });

  const { error } = await invoke(controller, "deleteItem", {
    params: { id: String(item._id) },
  });

  assert.ok(error instanceof ApiError);
  assert.equal(error.statusCode, 500);
  assert.equal(error.code, "CLOUDINARY_DELETE_FAILED");
  assert.equal(socketService.events.item_deleted.length, 0);

  const storedItem = await Item.findById(item._id).lean();
  assert.notEqual(storedItem, null);
});

test("deleteItem reports missing items as 404 without touching Cloudinary", async () => {
  const cloudinaryService = createCloudinaryStub();
  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService,
    integrationService: { async getInspirationalQuote() { return null; } },
    socketService: createSocketStub(),
  });

  const { error } = await invoke(controller, "deleteItem", {
    params: { id: "653000000000000000000002" },
  });

  assert.ok(error instanceof ApiError);
  assert.equal(error.statusCode, 404);
  assert.equal(error.code, "ITEM_NOT_FOUND");
  assert.equal(cloudinaryService.calls.deleteAsset.length, 0);

test("PUT /api/items/:id rejects invalid ID with 400 INVALID_ITEM_ID", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${baseUrl}/api/items/not-an-id`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Updated" }),
    });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(body.code, "INVALID_ITEM_ID");
    assert.equal(body.message, "Invalid MongoDB item ID.");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("PUT /api/items/:id returns 404 ITEM_NOT_FOUND for missing item", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const missingId = "653000000000000000000003";
    const response = await fetch(`${baseUrl}/api/items/${missingId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Updated" }),
    });
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.equal(body.code, "ITEM_NOT_FOUND");
    assert.equal(body.message, "Item not found.");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("multipart POST through real route passes middleware chain to controller", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    // Valid PNG signature passes multer fileFilter + validateFileSignature
    const formData = new FormData();
    formData.append("title", "HTTP multipart test");
    formData.append("description", "Exercises real route middleware chain.");
    formData.append("file", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(64).fill(0)])]), "http-test.png");

    const response = await fetch(`${baseUrl}/api/items`, {
      method: "POST",
      body: formData,
    });
    const body = await response.json();

    // Middleware chain success means we passed multer + signature validation
    // and reached the controller. Cloudinary may reject the synthetic bytes
    // (FILE_UPLOAD_FAILED 500) — that still proves the full middleware chain
    // executed. Rejections at middleware level would be 400 FILE_REQUIRED
    // or 400 INVALID_FILE_SIGNATURE, which we explicitly exclude here.
    assert.notEqual(response.status, 400, `Expected middleware chain to pass, got 400: ${body.code}`);
    assert.notEqual(body.code, "FILE_REQUIRED");
    assert.notEqual(body.code, "INVALID_FILE_SIGNATURE");
    assert.notEqual(body.code, "UNEXPECTED_UPLOAD_FIELD");

    // Either full success (real Cloudinary accepts) or controller-level
    // Cloudinary failure — both prove the route wiring is correct.
    if (response.status === 201) {
      assert.equal(body.success, true);
      assert.equal(body.data.title, "HTTP multipart test");
      assert.ok(body.data._id);
      assert.ok(body.data.fileUrl);
      assert.ok(body.data.publicId);
      // Clean up the created item
      const { default: Item } = await import("../src/models/Item.js");
      await Item.deleteOne({ _id: body.data._id });
    } else {
      // Controller reached Cloudinary and it rejected synthetic bytes — expected
      assert.equal(body.code, "FILE_UPLOAD_FAILED");
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

});
