/**
 * DropLive Backend — Cloudinary Storage Service
 * =============================================
 *
 * Single integration point with Cloudinary. Wraps upload, signed download
 * URL generation and deletion behind a clean API, and normalizes every
 * failure into `CloudinaryServiceError` so callers never see raw SDK errors.
 *
 * All assets live under the `DropLive/` folder:
 *   - images  → `resource_type: "image"` (transformable, plain HTTPS URL)
 *   - documents → `resource_type: "raw"` (served through a signed
 *     attachment URL that forces a download with the original filename)
 *
 * @module services/cloudinaryService
 */

import streamifier from "streamifier";
import { configureCloudinary } from "../config/cloudinary.js";

/**
 * Typed error for every Cloudinary failure. Carries the failing `operation`
 * (`upload` | `download` | `delete`) and the original `cause`.
 * The global error handler maps it to 502 `CLOUDINARY_SERVICE_UNAVAILABLE`.
 */
export class CloudinaryServiceError extends Error {
  constructor(message, operation, cause) {
    super(message);
    this.name = "CloudinaryServiceError";
    this.operation = operation;
    this.cause = cause;
  }
}

/**
 * Sanitizes a client-supplied filename for use in a download URL:
 * strips directory separators and control characters, falling back to
 * `download` when nothing usable remains.
 *
 * @param {string} originalName - user-provided filename
 * @returns {string} safe filename
 */
function getDownloadFilename(originalName) {
  const filename = String(originalName || "download")
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

  return filename || "download";
}

/**
 * Cloudinary operations bound to the `DropLive` folder.
 *
 * Every method validates its inputs up-front and rejects with
 * `CloudinaryServiceError` on configuration or SDK failures.
 */
export class CloudinaryService {
  constructor() {
    /** Cloudinary folder that groups all project assets. */
    this.folder = "DropLive";
  }

  /**
   * Uploads an in-memory buffer to Cloudinary via an upload stream.
   *
   * For `raw` assets the resolved URL is already a signed attachment
   * download link (see `getDownloadUrl`).
   *
   * @param {Buffer} buffer              - file content
   * @param {string} originalName        - user-provided filename
   * @param {"image"|"raw"} [resourceType="image"] - Cloudinary resource type
   * @returns {Promise<{secureUrl: string, publicId: string, format: string, bytes: number, resourceType: string}>}
   * @throws {CloudinaryServiceError} on invalid input, config or upload failure
   */
  uploadBuffer(buffer, originalName, resourceType = "image") {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new CloudinaryServiceError(
        "A non-empty file buffer is required",
        "upload"
      );
    }

    if (!["image", "raw"].includes(resourceType)) {
      throw new CloudinaryServiceError(
        "A supported Cloudinary resource type is required",
        "upload"
      );
    }

    let cloudinary;

    try {
      cloudinary = configureCloudinary();
    } catch (error) {
      throw new CloudinaryServiceError(
        error.message,
        "upload",
        error
      );
    }

    return new Promise((resolve, reject) => {
      const filename = getDownloadFilename(originalName);
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: this.folder,
          resource_type: resourceType,
          use_filename: Boolean(originalName),
          unique_filename: true,
          overwrite: false,
          ...(resourceType === "raw" && {
            filename_override: filename,
          }),
        },
        (error, result) => {
          if (error) {
            reject(
              new CloudinaryServiceError(
                "Cloudinary upload failed",
                "upload",
                error
              )
            );
            return;
          }

          // Raw assets must be downloadable with their original name, so the
          // stored URL is upgraded to a signed attachment link here.
          const secureUrl = resourceType === "raw"
            ? this.getDownloadUrl(
                result.secure_url,
                result.public_id,
                filename,
                resourceType,
                result.version
              )
            : result.secure_url;

          resolve({
            secureUrl,
            publicId: result.public_id,
            format: result.format,
            bytes: result.bytes,
            resourceType: result.resource_type || resourceType,
          });
        }
      );

      streamifier.createReadStream(buffer).pipe(uploadStream);
    });
  }

  /**
   * Builds the URL served to clients.
   *
   * - Images: returned unchanged (Cloudinary HTTPS URL).
   * - Raw documents: converted into a signed, versioned attachment URL
   *   (`fl_attachment`) that forces a download and preserves the original
   *   filename; the asset version is taken from the explicit argument or
   *   parsed from the stored URL to keep URLs cache-busting and valid.
   *
   * @param {string} secureUrl   - stored Cloudinary URL
   * @param {string} publicId    - Cloudinary public id
   * @param {string} originalName- filename suggested to the browser
   * @param {"image"|"raw"} [resourceType="raw"]
   * @param {number|string} [assetVersion] - explicit asset version
   * @returns {string} URL ready to return to the client
   * @throws {CloudinaryServiceError} when asset details are invalid
   */
  getDownloadUrl(
    secureUrl,
    publicId,
    originalName,
    resourceType = "raw",
    assetVersion
  ) {
    if (
      typeof secureUrl !== "string"
      || !publicId
      || typeof publicId !== "string"
      || !["image", "raw"].includes(resourceType)
    ) {
      throw new CloudinaryServiceError(
        "Valid Cloudinary asset details are required to build a download URL",
        "download"
      );
    }

    if (resourceType !== "raw") {
      return secureUrl;
    }

    let cloudinary;
    try {
      cloudinary = configureCloudinary();
    } catch (error) {
      throw new CloudinaryServiceError(
        error.message,
        "download",
        error
      );
    }

    const versionMatch = new URL(secureUrl).pathname.match(/\/v(\d+)\//);
    return cloudinary.url(publicId, {
      resource_type: "raw",
      secure: true,
      version: assetVersion ? String(assetVersion) : versionMatch?.[1],
      flags: "attachment",
      sign_url: true,
      long_url_signature: true,
    });
  }

  /**
   * Deletes an asset from Cloudinary (invalidating CDN caches).
   *
   * Deleting an asset that no longer exists is treated as success so
   * cleanup paths stay idempotent.
   *
   * @param {string} publicId - Cloudinary public id
   * @param {"image"|"raw"} [resourceType="image"]
   * @returns {Promise<object>} raw Cloudinary destroy result
   * @throws {CloudinaryServiceError} on invalid input or SDK failure
   */
  async deleteAsset(publicId, resourceType = "image") {
    if (!publicId || typeof publicId !== "string") {
      throw new CloudinaryServiceError(
        "A valid Cloudinary public ID is required",
        "delete"
      );
    }

    if (!["image", "raw"].includes(resourceType)) {
      throw new CloudinaryServiceError(
        "A supported Cloudinary resource type is required",
        "delete"
      );
    }

    let cloudinary;

    try {
      cloudinary = configureCloudinary();
    } catch (error) {
      throw new CloudinaryServiceError(
        error.message,
        "delete",
        error
      );
    }

    try {
      const result = await cloudinary.uploader.destroy(publicId, {
        resource_type: resourceType,
        invalidate: true,
      });

      if (!["ok", "not found"].includes(result.result)) {
        throw new Error(`Unexpected Cloudinary deletion result: ${result.result}`);
      }

      return result;
    } catch (error) {
      throw new CloudinaryServiceError(
        "Cloudinary asset deletion failed",
        "delete",
        error
      );
    }
  }
}

// Singleton instance consumed by the controllers.
export default new CloudinaryService();
