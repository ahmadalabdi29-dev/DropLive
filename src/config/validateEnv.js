/**
 * DropLive Backend — Environment Variable Validation
 * ==================================================
 *
 * Fail-fast validation executed once at boot (before the database or the
 * HTTP server are touched). Every required variable is checked for presence
 * and, where applicable, for a well-formed value so that misconfiguration
 * is reported as a single aggregated error instead of failing at runtime.
 *
 * Deliberately contains **no** secret values — only variable names and
 * validation rules.
 *
 * @module config/validateEnv
 */

import { getAllowedOrigins } from "./allowedOrigins.js";

/** Variables that must be present and non-empty. */
const REQUIRED_VARIABLES = [
  "PORT",
  "NODE_ENV",
  "MONGODB_URI",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "NOTIFICATION_EMAIL",
  "PUBLIC_API_URL",
  "SOCKET_CORS_ORIGIN",
];

/** Accepted values of `NODE_ENV`. */
const ALLOWED_NODE_ENVIRONMENTS = new Set([
  "development",
  "production",
  "test",
]);

/**
 * @param {string} value - candidate MongoDB connection string
 * @returns {boolean} true when the value is a valid `mongodb:` / `mongodb+srv:` URI
 */
function isValidMongoUri(value) {
  try {
    const parsed = new URL(value);
    return (
      ["mongodb:", "mongodb+srv:"].includes(parsed.protocol) &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * @param {string} value - candidate URL
 * @returns {boolean} true when the value is an absolute http(s) URL
 */
function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * @param {string} value - candidate browser origin
 * @returns {boolean} true when the value is exactly `protocol://host[:port]`
 */
function isValidOrigin(origin) {
  try {
    const parsed = new URL(origin);
    return (
      ["http:", "https:"].includes(parsed.protocol) &&
      parsed.origin === origin
    );
  } catch {
    return false;
  }
}

/**
 * Generic alphanumeric credential check (Cloudinary key/secret).
 *
 * @param {string} value - candidate credential
 * @returns {boolean}
 */
function isValidCredential(value) {
  return /^[A-Za-z0-9_-]+$/.test(value);
}

/**
 * @param {string} value - candidate Cloudinary cloud name
 * @returns {boolean} true when the name matches Cloud naming rules
 */
function isValidCloudName(value) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
}

/**
 * @param {string} value - candidate Resend API key
 * @returns {boolean} true when the value carries the `re_` prefix
 */
function isValidResendKey(value) {
  return /^re_[A-Za-z0-9_-]+$/.test(value);
}

/**
 * Detects an e-mail address in plain (`a@b.tld`) or RFC 5322 name form
 * (`Name <a@b.tld>`), used to validate sender/recipient addresses.
 *
 * @param {string} value - candidate e-mail string
 * @returns {boolean}
 */
function containsEmailAddress(value) {
  const emailPattern = /^[^\s<>@]+@[^\s<>.]+\.[A-Za-z]{2,}$/;
  const namedEmailPattern = /<([^<>@\s]+@[^<>\s.]+\.[A-Za-z]{2,})>/;

  return emailPattern.test(value.trim()) || namedEmailPattern.test(value);
}

/**
 * Per-variable value rules. Each entry pairs a variable name with a
 * predicate that must accept the trimmed value.
 *
 * `SOCKET_CORS_ORIGIN` is validated separately because it is a list.
 */
const VALUE_CHECKS = [
  ["PORT", (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535],
  ["NODE_ENV", (value) => ALLOWED_NODE_ENVIRONMENTS.has(value)],
  ["MONGODB_URI", isValidMongoUri],
  ["CLOUDINARY_CLOUD_NAME", isValidCloudName],
  ["CLOUDINARY_API_KEY", isValidCredential],
  ["CLOUDINARY_API_SECRET", isValidCredential],
  ["RESEND_API_KEY", isValidResendKey],
  ["RESEND_FROM_EMAIL", containsEmailAddress],
  ["NOTIFICATION_EMAIL", containsEmailAddress],
  ["PUBLIC_API_URL", isValidHttpUrl],
];

/**
 * Validates the whole environment: presence of every required variable,
 * format of each value, and well-formedness of every allowed socket origin.
 *
 * All problems are collected and reported in one shot so operators can fix
 * the configuration in a single pass.
 *
 * @param {Record<string, string|undefined>} [environment=process.env] - source of variables
 * @returns {void}
 * @throws {Error} aggregated message listing every missing/invalid variable
 */
export function validateEnvironment(environment = process.env) {
  const missingVariables = REQUIRED_VARIABLES.filter(
    (name) => typeof environment[name] !== "string" || !environment[name].trim()
  );
  const invalidVariables = VALUE_CHECKS.filter(
    ([name, isValid]) =>
      typeof environment[name] === "string" &&
      environment[name].trim() &&
      !isValid(environment[name].trim())
  ).map(([name]) => name);

  const origins = typeof environment.SOCKET_CORS_ORIGIN === "string"
    && environment.SOCKET_CORS_ORIGIN.trim()
    ? getAllowedOrigins(environment.SOCKET_CORS_ORIGIN.trim())
    : [];

  if (
    typeof environment.SOCKET_CORS_ORIGIN === "string"
    && environment.SOCKET_CORS_ORIGIN.trim()
    && (origins.length === 0 || origins.some((origin) => !isValidOrigin(origin)))
  ) {
    invalidVariables.push("SOCKET_CORS_ORIGIN");
  }

  if (missingVariables.length > 0 || invalidVariables.length > 0) {
    const issues = [];

    if (missingVariables.length > 0) {
      issues.push(`Missing required variables: ${missingVariables.join(", ")}`);
    }

    if (invalidVariables.length > 0) {
      issues.push(`Invalid variable values: ${invalidVariables.join(", ")}`);
    }

    throw new Error(`Environment validation failed. ${issues.join(". ")}.`);
  }
}

export default validateEnvironment;
