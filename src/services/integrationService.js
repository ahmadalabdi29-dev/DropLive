/**
 * DropLive Backend — External Integrations Service
 * ================================================
 *
 * Aggregates the two third-party integrations used by DropLive:
 *
 *   1. Public Quote API  — Axios GET to `PUBLIC_API_URL`, normalized to
 *      `{ quote, author }`, with timeout/unavailable/invalid-response
 *      failures mapped to stable `QUOTE_API_*` codes.
 *   2. Resend Email      — notification e-mail sent after a successful
 *      upload, guarded by a hard 10 s timeout.
 *
 * Both integrations are best-effort at the controller level: a failure is
 * logged but never breaks the primary upload flow.
 *
 * @module services/integrationService
 */

import axios from "axios";
import { Resend } from "resend";
import ApiError from "../utils/ApiError.js";

// Quote request timeout (ms) — configurable, defaults to 5 s.
const configuredQuoteTimeout = Number(process.env.PUBLIC_API_TIMEOUT_MS);
const QUOTE_REQUEST_TIMEOUT_MS =
  Number.isFinite(configuredQuoteTimeout) && configuredQuoteTimeout > 0
    ? configuredQuoteTimeout
    : 5000;
/** Hard cap for the Resend API call (ms). */
const EMAIL_REQUEST_TIMEOUT_MS = 10000;

// Dedicated Axios instance so the timeout only applies to quote requests.
const quoteApiClient = axios.create({
  timeout: QUOTE_REQUEST_TIMEOUT_MS,
});

// Lazily created Resend client, rebuilt whenever the API key changes
// (useful in tests that swap credentials at runtime).
let resendClient = null;
let resendClientKey = null;

/**
 * Returns a Resend client for the current `RESEND_API_KEY`, or `null`
 * when no key is configured (email notifications are then skipped).
 *
 * @returns {import("resend").Resend|null}
 */
function getResendClient() {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    return null;
  }

  if (!resendClient || resendClientKey !== apiKey) {
    resendClient = new Resend(apiKey);
    resendClientKey = apiKey;
  }

  return resendClient;
}

/**
 * Races a promise against a timer so a hung dependency can never stall
 * the request indefinitely. The timer is always cleared to avoid leaks.
 *
 * @param {Promise<*>} promise - operation to guard
 * @param {number} timeoutMs   - timeout in milliseconds
 * @returns {Promise<*>} the original value, or rejects with OPERATION_TIMEOUT
 */
function withTimeout(promise, timeoutMs) {
  let timer = null;

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Operation timed out after ${timeoutMs}ms`);
      error.code = "OPERATION_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
  });
}

/**
 * Fetches a random inspirational quote from the configured public API.
 *
 * Failure mapping:
 *   - missing configuration → 500 `PUBLIC_API_URL_MISSING`
 *   - timeout               → 500 `QUOTE_API_TIMEOUT`   (controller → 504)
 *   - network/server error  → 500 `QUOTE_API_UNAVAILABLE`(controller → 502)
 *   - malformed payload     → 500 `QUOTE_API_INVALID_RESPONSE`
 *
 * @returns {Promise<{quote: string, author: string}>} normalized quote
 * @throws {ApiError} with one of the `QUOTE_API_*` codes above
 */
export async function getInspirationalQuote() {
  const apiUrl = process.env.PUBLIC_API_URL;

  if (!apiUrl) {
    throw ApiError.internal(
      "The quote API URL is not configured.",
      "PUBLIC_API_URL_MISSING"
    );
  }

  let response;

  try {
    response = await quoteApiClient.get(apiUrl);
  } catch (error) {
    if (!axios.isAxiosError(error)) {
      throw error;
    }

    const isTimeout = ["ECONNABORTED", "ETIMEDOUT"].includes(error.code);

    throw ApiError.internal(
      isTimeout ? "The quote API request timed out." : "The quote API is unavailable.",
      isTimeout ? "QUOTE_API_TIMEOUT" : "QUOTE_API_UNAVAILABLE"
    );
  }

  const quote = response.data?.quote;
  const author = response.data?.author;

  if (typeof quote !== "string" || !quote.trim()) {
    throw ApiError.internal(
      "The quote API returned an invalid response.",
      "QUOTE_API_INVALID_RESPONSE"
    );
  }

  return {
    quote: quote.trim(),
    author: typeof author === "string" && author.trim()
      ? author.trim()
      : "Unknown",
  };
}

/**
 * Sends the "new file uploaded" notification e-mail via Resend.
 *
 * @param {{title: string, description?: string, fileName: string, fileUrl: string}} item
 *        the newly created item
 * @returns {Promise<void>} resolves when the message is accepted
 * @throws {ApiError} `EMAIL_NOTIFICATION_NOT_CONFIGURED` or
 *                    `EMAIL_NOTIFICATION_FAILED`
 */
export async function sendUploadNotification(item) {
  const from = process.env.RESEND_FROM_EMAIL;
  const to = process.env.NOTIFICATION_EMAIL;
  const client = getResendClient();

  if (!client || !from || !to) {
    throw ApiError.internal(
      "Email notification is not configured.",
      "EMAIL_NOTIFICATION_NOT_CONFIGURED"
    );
  }

  let response;

  try {
    response = await withTimeout(
      client.emails.send({
        from,
        to,
        subject: "New file uploaded to DropLive",
        text: [
          "A new file has been uploaded to DropLive.",
          "",
          `Title: ${item.title}`,
          `Description: ${item.description || "No description provided"}`,
          `Uploaded filename: ${item.fileName}`,
          `Cloudinary file URL: ${item.fileUrl}`,
        ].join("\n"),
      }),
      EMAIL_REQUEST_TIMEOUT_MS
    );
  } catch {
    throw ApiError.internal(
      "Email notification delivery failed.",
      "EMAIL_NOTIFICATION_FAILED"
    );
  }

  if (response.error) {
    throw ApiError.internal(
      "Email notification delivery failed.",
      "EMAIL_NOTIFICATION_FAILED"
    );
  }
}

// Public service surface consumed by the controllers.
export default { getInspirationalQuote, sendUploadNotification };
