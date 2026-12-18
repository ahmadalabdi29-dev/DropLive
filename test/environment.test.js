import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEnvironment } from "../src/config/validateEnv.js";

function validEnvironment() {
  return {
    PORT: "3000",
    NODE_ENV: "test",
    MONGODB_URI: "mongodb://127.0.0.1:27017/droplive",
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-api-key",
    CLOUDINARY_API_SECRET: "test-api-secret",
    RESEND_API_KEY: "re_test_key",
    RESEND_FROM_EMAIL: "DropLive <sender@example.test>",
    NOTIFICATION_EMAIL: "recipient@example.test",
    PUBLIC_API_URL: "https://api.example.test/quotes",
    SOCKET_CORS_ORIGIN: "http://localhost:3000, https://frontend.example.test",
  };
}

test("environment validator accepts complete valid configuration", () => {
  assert.doesNotThrow(() => validateEnvironment(validEnvironment()));
});

test("environment validator reports missing variables without exposing values", () => {
  const environment = validEnvironment();
  delete environment.CLOUDINARY_API_KEY;
  environment.CLOUDINARY_API_SECRET = "do-not-print-this-secret";

  assert.throws(
    () => validateEnvironment(environment),
    (error) =>
      error.message.includes("CLOUDINARY_API_KEY") &&
      !error.message.includes("do-not-print-this-secret")
  );
});

test("environment validator reports invalid configuration by variable name", () => {
  const environment = validEnvironment();
  environment.PORT = "70000";
  environment.NODE_ENV = "invalid";
  environment.MONGODB_URI = "https://database.example.test";
  environment.PUBLIC_API_URL = "file:///quotes.json";
  environment.SOCKET_CORS_ORIGIN = "*";

  assert.throws(
    () => validateEnvironment(environment),
    (error) =>
      error.message.includes("PORT") &&
      error.message.includes("NODE_ENV") &&
      error.message.includes("MONGODB_URI") &&
      error.message.includes("PUBLIC_API_URL") &&
      error.message.includes("SOCKET_CORS_ORIGIN")
  );
});
