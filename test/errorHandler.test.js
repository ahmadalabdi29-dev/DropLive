import "dotenv/config";

import assert from "node:assert/strict";

import { once } from "node:events";

import { test } from "node:test";

import mongoose from "mongoose";

import multer from "multer";

import ApiError from "../src/utils/ApiError.js";



process.env.RESEND_API_KEY = "re_test_placeholder";

process.env.NODE_ENV = "test";

process.env.SOCKET_CORS_ORIGIN = "http://allowed.example";



const [{ default: app }, { default: errorHandler }, { default: Item }] =

  await Promise.all([

    import("../src/app.js"),

    import("../src/middlewares/errorHandler.js"),

    import("../src/models/Item.js"),

  ]);



function invokeErrorHandler(error) {

  const response = {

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



  errorHandler(error, {}, response, (nextError) => {

    throw nextError;

  });



  return response;

}



test("custom API errors return the standard JSON error shape", () => {

  const response = invokeErrorHandler(

    ApiError.badRequest("Title is required.", "TITLE_REQUIRED")

  );



  assert.equal(response.statusCode, 400);

  assert.equal(response.body.success, false);

  assert.equal(response.body.message, "Title is required.");

  assert.equal(response.body.data, null);

  assert.equal(response.body.code, "TITLE_REQUIRED");

  assert.equal(response.body.details, null);



  const validationResponse = invokeErrorHandler(

    ApiError.badRequest("Invalid item data.", "VALIDATION_ERROR", [

      { field: "title", message: "Title is required" },

    ])

  );



  assert.equal(validationResponse.body.code, "VALIDATION_ERROR");

  assert.deepEqual(validationResponse.body.details, [

    { field: "title", message: "Title is required" },

  ]);



  const serverErrorResponse = invokeErrorHandler(

    ApiError.internal("File upload failed.", "FILE_UPLOAD_FAILED", {

      cause: "provider said no",

    })

  );



  assert.equal(serverErrorResponse.statusCode, 500);

  assert.equal(serverErrorResponse.body.code, "FILE_UPLOAD_FAILED");

  assert.equal(serverErrorResponse.body.details, null);

  assert.equal(JSON.stringify(serverErrorResponse.body).includes("provider said no"), false);

});



test("Mongoose validation and cast errors are mapped to client errors", () => {

  const validationError = new Item({}).validateSync();

  const validationResponse = invokeErrorHandler(validationError);

  const castError = new mongoose.Error.CastError("ObjectId", "bad-id", "_id");

  const castResponse = invokeErrorHandler(castError);



  assert.equal(validationResponse.statusCode, 400);

  assert.equal(validationResponse.body.message, "Invalid request data.");

  assert.equal(castResponse.statusCode, 400);

  assert.equal(castResponse.body.message, "Invalid MongoDB identifier.");

});



test("Multer and Cloudinary errors use safe, consistent responses", () => {

  const multerResponse = invokeErrorHandler(

    new multer.MulterError("LIMIT_FILE_SIZE")

  );

  const cloudinaryError = new Error("sensitive provider details");

  cloudinaryError.name = "CloudinaryServiceError";

  const cloudinaryResponse = invokeErrorHandler(cloudinaryError);



  assert.equal(multerResponse.statusCode, 413);

  assert.equal(multerResponse.body.message, "File size cannot exceed 5 MB.");

  assert.equal(multerResponse.body.data, null);

  assert.equal(multerResponse.body.code, "FILE_TOO_LARGE");

  assert.equal(cloudinaryResponse.statusCode, 502);

  assert.equal(

    cloudinaryResponse.body.message,

    "File storage service is unavailable."

  );

  assert.equal(cloudinaryResponse.body.code, "CLOUDINARY_SERVICE_UNAVAILABLE");

  assert.equal(cloudinaryResponse.body.message.includes("sensitive"), false);

});



test("unexpected errors hide stack traces in production", () => {

  const previousEnvironment = process.env.NODE_ENV;

  process.env.NODE_ENV = "production";



  try {

    const response = invokeErrorHandler(new Error("internal detail"));



    assert.equal(response.statusCode, 500);

    assert.deepEqual(response.body, {

      success: false,

      message: "Internal server error.",

      data: null,

      code: "INTERNAL_SERVER_ERROR",

      details: null,

    });

  } finally {

    process.env.NODE_ENV = previousEnvironment;

  }

});



test("errors from item routes reach the global JSON error handler", async () => {

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  const baseUrl = `http://127.0.0.1:${server.address().port}`;



  try {

    const invalidIdResponse = await fetch(`${baseUrl}/api/items/not-an-object-id`);

    const invalidIdBody = await invalidIdResponse.json();

    assert.equal(invalidIdResponse.status, 400);

    assert.deepEqual(

      {

        success: invalidIdBody.success,

        message: invalidIdBody.message,

        data: invalidIdBody.data,

        code: invalidIdBody.code,

      },

      {

        success: false,

        message: "Invalid MongoDB item ID.",

        data: null,

        code: "INVALID_ITEM_ID",

      }

    );



    const formData = new FormData();

    formData.append("unexpected", new Blob(["image"]), "image.png");

    const multerResponse = await fetch(`${baseUrl}/api/items`, {

      method: "POST",

      body: formData,

    });

    const multerBody = await multerResponse.json();

    assert.equal(multerResponse.status, 400);

    assert.deepEqual(

      {

        success: multerBody.success,

        message: multerBody.message,

        data: multerBody.data,

        code: multerBody.code,

      },

      {

        success: false,

        message: 'The upload field must be named "file".',

        data: null,

        code: "UNEXPECTED_UPLOAD_FIELD",

      }

    );

  } finally {

    await new Promise((resolve, reject) => {

      server.close((error) => error ? reject(error) : resolve());

    });

  }

});



test("health endpoint reports app environment and database connection state", async () => {

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  const baseUrl = `http://127.0.0.1:${server.address().port}`;



  try {

    const response = await fetch(`${baseUrl}/api/health`);

    const body = await response.json();



    assert.equal(response.status, 200);

    assert.equal(body.success, true);

    assert.equal(body.data.status, "ok");

    assert.equal(body.data.environment, "test");

    assert.equal(typeof body.data.database.connected, "boolean");

    assert.ok(["connected", "disconnected", "connecting", "disconnecting", "unknown"].includes(

      body.data.database.status

    ));

  } finally {

    await new Promise((resolve, reject) => {

      server.close((error) => error ? reject(error) : resolve());

    });

  }

});



test("undefined routes return the standard 404 JSON response", async () => {

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  const baseUrl = `http://127.0.0.1:${server.address().port}`;



  try {

    const response = await fetch(`${baseUrl}/api/undefined?token=private-value`);

    const body = await response.json();



    assert.equal(response.status, 404);

    assert.deepEqual(

      {

        success: body.success,

        message: body.message,

        data: body.data,

        code: body.code,

      },

      {

        success: false,

        message: "Route not found.",

        data: null,

        code: "ROUTE_NOT_FOUND",

      }

    );

    assert.equal(JSON.stringify(body).includes("private-value"), false);

  } finally {

    await new Promise((resolve, reject) => {

      server.close((error) => error ? reject(error) : resolve());

    });

  }

});



test("HTTP CORS is restricted to configured origins and Helmet headers are present", async () => {

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  const baseUrl = `http://127.0.0.1:${server.address().port}`;



  try {

    const allowedResponse = await fetch(`${baseUrl}/api/undefined`, {

      headers: { Origin: "http://allowed.example" },

    });

    assert.equal(

      allowedResponse.headers.get("access-control-allow-origin"),

      "http://allowed.example"

    );

    assert.equal(allowedResponse.headers.get("x-content-type-options"), "nosniff");

    assert.equal(allowedResponse.headers.get("x-frame-options"), "SAMEORIGIN");



    const deniedResponse = await fetch(`${baseUrl}/api/undefined`, {

      headers: { Origin: "http://blocked.example" },

    });

    assert.equal(deniedResponse.headers.get("access-control-allow-origin"), null);

  } finally {

    await new Promise((resolve, reject) => {

      server.close((error) => error ? reject(error) : resolve());

    });

  }


test("rate limiter returns 429 with RATE_LIMITED code after exceeding the limit", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const port = server.address().port;

  try {
    let status = 200;
    let body = null;
    let rateLimited = false;

    // Make requests until we hit the rate limit (100 per 15 min window)
    for (let i = 0; i < 105; i++) {
      const response = await fetch(`${baseUrl}/api/health`);
      status = response.status;
      body = await response.json();
      if (status === 429) {
        rateLimited = true;
        break;
      }
    }

    assert.ok(rateLimited, "Expected to receive a 429 rate-limited response within 105 requests");
    assert.equal(status, 429);
    assert.equal(body.success, false);
    assert.equal(body.data, null);
    assert.equal(body.code, "RATE_LIMITED");
    assert.equal(typeof body.message, "string");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("invalid JSON body returns 400 with INVALID_JSON code", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const controller = new AbortController();
    const response = await fetch(`${baseUrl}/api/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{ invalid json",
      signal: controller.signal,
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.data, null);
    assert.equal(body.code, "INVALID_JSON");
    assert.equal(typeof body.message, "string");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

});
