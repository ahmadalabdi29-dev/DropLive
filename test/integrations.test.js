import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

process.env.RESEND_API_KEY = "re_test_placeholder";
process.env.RESEND_FROM_EMAIL = "DropLive Test <sender@example.test>";
process.env.NOTIFICATION_EMAIL = "recipient@example.test";
process.env.PUBLIC_API_TIMEOUT_MS = "300";

const [{ default: app }, { default: Item }, { ItemController }, integrationModule, database] =
  await Promise.all([
    import("../src/app.js"),
    import("../src/models/Item.js"),
    import("../src/controllers/itemController.js"),
    import("../src/services/integrationService.js"),
    import("../src/config/db.js"),
  ]);

const { getInspirationalQuote, sendUploadNotification } = integrationModule;
const { connectDatabase, disconnectDatabase } = database;
const testPublicIds = [];

before(async () => {
  await connectDatabase();
});

after(async () => {
  if (testPublicIds.length > 0) {
    await Item.deleteMany({ publicId: { $in: testPublicIds } });
  }

  await disconnectDatabase();
});

function createQuoteProvider() {
  return createServer((req, res) => {
    res.setHeader("content-type", "application/json");

    if (req.url === "/unavailable") {
      res.writeHead(503);
      res.end(JSON.stringify({ message: "provider unavailable" }));
      return;
    }

    if (req.url === "/malformed") {
      res.writeHead(200);
      res.end(JSON.stringify({ unexpected: true }));
      return;
    }

    if (req.url === "/hang") {
      return;
    }

    res.writeHead(200);
    res.end(JSON.stringify({
      quote: "  Keep moving forward.  ",
      author: "  A. User  ",
    }));
  });
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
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

function createUploadRequest() {
  return {
    body: {
      title: "Integration test upload",
      description: "Testing external integrations.",
    },
    file: {
      buffer: Buffer.from("test image"),
      originalname: "integration-test.png",
      mimetype: "image/png",
      size: 10,
    },
  };
}

function createItemController(integrationService, socketEvents = []) {
  const publicId = `integration-tests/${randomUUID()}`;
  testPublicIds.push(publicId);

  const controller = new ItemController({
    itemModel: Item,
    cloudinaryService: {
      async uploadBuffer() {
        return {
          secureUrl: "https://res.cloudinary.com/test/integration-test.png",
          publicId,
        };
      },
      async deleteAsset() {},
    },
    integrationService,
    socketService: {
      broadcastItemCreated() {
        socketEvents.push("item_created");
      },
    },
  });

  return controller;
}

async function createItem(controller) {
  const response = createResponseRecorder();
  await controller.createItem(
    createUploadRequest(),
    response,
    (error) => {
      throw error;
    }
  );
  return response;
}

test("Axios quote retrieval and GET endpoint normalize responses and handle provider failures", async () => {
  const provider = createQuoteProvider();
  const providerUrl = await listen(provider);
  const appServer = app.listen(0, "127.0.0.1");
  await once(appServer, "listening");
  const appUrl = `http://127.0.0.1:${appServer.address().port}`;

  try {
    process.env.PUBLIC_API_URL = `${providerUrl}/quote`;
    assert.deepEqual(await getInspirationalQuote(), {
      quote: "Keep moving forward.",
      author: "A. User",
    });

    const successResponse = await fetch(`${appUrl}/api/integrations/quote`);
    const successBody = await successResponse.json();
    assert.equal(successResponse.status, 200);
    assert.deepEqual(Object.keys(successBody).sort(), ["data", "message", "success"]);
    assert.equal(successBody.success, true);
    assert.equal(successBody.message, "Quote retrieved successfully.");
    assert.deepEqual(successBody.data, {
      quote: "Keep moving forward.",
      author: "A. User",
    });

    process.env.PUBLIC_API_URL = `${providerUrl}/unavailable`;
    const unavailableResponse = await fetch(`${appUrl}/api/integrations/quote`);
    const unavailableBody = await unavailableResponse.json();
    assert.equal(unavailableResponse.status, 502);
    assert.deepEqual(Object.keys(unavailableBody).sort(), ["code", "data", "details", "message", "success"]);
    assert.deepEqual(unavailableBody, {
      success: false,
      message: "The quote provider is currently unavailable.",
      data: null,
      code: "QUOTE_API_UNAVAILABLE",
      details: null,
    });

    process.env.PUBLIC_API_URL = `${providerUrl}/malformed`;
    const malformedResponse = await fetch(`${appUrl}/api/integrations/quote`);
    const malformedBody = await malformedResponse.json();
    assert.equal(malformedResponse.status, 502);
    assert.deepEqual(malformedBody, {
      success: false,
      message: "The quote provider is currently unavailable.",
      data: null,
      code: "QUOTE_API_INVALID_RESPONSE",
      details: null,
    });
  } finally {
    await close(appServer);
    await close(provider);
  }
});

test("a retrieved quote is stored in MongoDB with the created item", async () => {
  const provider = createQuoteProvider();
  const providerUrl = await listen(provider);
  process.env.PUBLIC_API_URL = `${providerUrl}/quote`;

  try {
    const controller = createItemController({
      getInspirationalQuote,
      async sendUploadNotification() {},
    });
    const response = await createItem(controller);
    const storedItem = await Item.findById(response.body.data._id).lean();

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.message, "Item created successfully.");
    assert.deepEqual(storedItem.extraData, {
      quote: "Keep moving forward.",
      author: "A. User",
    });
  } finally {
    await close(provider);
  }
});

test("quote API failure does not prevent item persistence", async () => {
  process.env.PUBLIC_API_URL = "http://127.0.0.1:1/unreachable";
  const controller = createItemController({
    getInspirationalQuote,
    async sendUploadNotification() {},
  });
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const response = await createItem(controller);
    const storedItem = await Item.findById(response.body.data._id).lean();

    assert.equal(response.statusCode, 201);
    assert.equal(storedItem.extraData, null);
  } finally {
    console.error = originalConsoleError;
  }
});

test("Resend sends the required email content and reports delivery failures safely", async () => {
  const originalFetch = globalThis.fetch;
  const item = {
    title: "Email test upload",
    description: "Email notification details.",
    fileName: "email-test.png",
    fileUrl: "https://res.cloudinary.com/test/email-test.png",
  };

  try {
    let requestBody;
    globalThis.fetch = async (url, options) => {
      assert.equal(new URL(url).pathname, "/emails");
      requestBody = JSON.parse(options.body);
      return new Response(JSON.stringify({ id: "test-message-id" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await sendUploadNotification(item);
    assert.equal(requestBody.from, process.env.RESEND_FROM_EMAIL);
    assert.equal(requestBody.to, process.env.NOTIFICATION_EMAIL);
    assert.equal(requestBody.subject, "New file uploaded to DropLive");
    assert.ok(requestBody.text.includes(item.title));
    assert.ok(requestBody.text.includes(item.description));
    assert.ok(requestBody.text.includes(item.fileName));
    assert.ok(requestBody.text.includes(item.fileUrl));

    globalThis.fetch = async () => new Response(JSON.stringify({
      name: "validation_error",
      message: "provider response must not be exposed",
    }), {
      status: 422,
      headers: { "content-type": "application/json" },
    });

    await assert.rejects(sendUploadNotification(item), (error) =>
      error.code === "EMAIL_NOTIFICATION_FAILED" &&
      !error.message.includes("provider response must not be exposed")
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("quote provider timeout is reported as 504 without leaking internals", async () => {
  const provider = createQuoteProvider();
  const providerUrl = await listen(provider);
  const appServer = app.listen(0, "127.0.0.1");
  await once(appServer, "listening");
  const appUrl = `http://127.0.0.1:${appServer.address().port}`;
  process.env.PUBLIC_API_URL = `${providerUrl}/hang`;

  try {
    const response = await fetch(`${appUrl}/api/integrations/quote`);
    const body = await response.json();

    assert.equal(response.status, 504);
    assert.equal(body.success, false);
    assert.equal(body.code, "QUOTE_API_TIMEOUT");
    assert.equal(body.data, null);
    assert.equal(JSON.stringify(body).includes("hang"), false);
  } finally {
    await close(appServer);
    await close(provider);
  }
});

test("quote failure and email success are fully independent in one upload", async () => {
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const socketEvents = [];
  const sentBodies = [];
  process.env.PUBLIC_API_URL = "http://127.0.0.1:1/unreachable";

  const controller = createItemController({
    getInspirationalQuote,
    async sendUploadNotification(item) {
      globalThis.fetch = async (url, options) => {
        assert.equal(new URL(url).pathname, "/emails");
        sentBodies.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ id: "independent-message-id" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };
      return integrationModule.sendUploadNotification(item);
    },
  }, socketEvents);
  console.error = () => {};

  try {
    const response = await createItem(controller);
    const storedItem = await Item.findById(response.body.data._id).lean();

    assert.equal(response.statusCode, 201);
    assert.equal(storedItem.extraData, null);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].subject, "New file uploaded to DropLive");
    assert.ok(sentBodies[0].text.includes("Integration test upload"));
    assert.deepEqual(socketEvents, ["item_created"]);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test("email failure does not roll back an item or prevent its Socket.IO event", async () => {
  const provider = createQuoteProvider();
  const providerUrl = await listen(provider);
  process.env.PUBLIC_API_URL = `${providerUrl}/quote`;
  const socketEvents = [];
  const controller = createItemController({
    getInspirationalQuote,
    async sendUploadNotification() {
      const error = new Error("email provider response must not be logged");
      error.code = "EMAIL_NOTIFICATION_FAILED";
      throw error;
    },
  }, socketEvents);
  const originalConsoleError = console.error;
  const loggedErrors = [];
  console.error = (...args) => loggedErrors.push(args);

  try {
    const response = await createItem(controller);
    const storedItem = await Item.findById(response.body.data._id).lean();

    assert.equal(response.statusCode, 201);
    assert.deepEqual(storedItem.extraData, {
      quote: "Keep moving forward.",
      author: "A. User",
    });
    assert.deepEqual(socketEvents, ["item_created"]);
    assert.equal(
      JSON.stringify(loggedErrors).includes("email provider response must not be logged"),
      false
    );
  } finally {
    console.error = originalConsoleError;
    await close(provider);
  }
});
