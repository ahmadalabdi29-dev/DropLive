/**
 * DropLive Backend — Cloudinary SDK Configuration
 * ===============================================
 *
 * Lazily configures the Cloudinary v2 SDK from environment variables.
 * The function is called on every upload/download/delete operation so the
 * SDK is always configured even when `.env` is reloaded at runtime.
 *
 * Throws when any credential is missing, which the service layer converts
 * into a `CloudinaryServiceError`.
 *
 * @module config/cloudinary
 */

import { v2 as cloudinary } from "cloudinary";

/**
 * Validates the three Cloudinary credentials and applies them to the SDK.
 *
 * @returns {object} the configured Cloudinary v2 instance
 * @throws {Error} when one or more credentials are missing
 */
export function configureCloudinary() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  const missingVariables = [
    !cloudName && "CLOUDINARY_CLOUD_NAME",
    !apiKey && "CLOUDINARY_API_KEY",
    !apiSecret && "CLOUDINARY_API_SECRET",
  ].filter(Boolean);

  if (missingVariables.length > 0) {
    throw new Error(
      `Missing Cloudinary environment variables: ${missingVariables.join(", ")}`
    );
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return cloudinary;
}

export default configureCloudinary;
