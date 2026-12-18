/**
 * DropLive Backend — File Upload & Content Validation
 * ===================================================
 *
 * Multer-based upload pipeline with content-level (magic byte) verification,
 * so a renamed or spoofed file can never be stored:
 *
 *   uploadSingleFile            → buffers the file in memory (max 5 MB, 1 file)
 *   validateUploadedFile        → required-file check + signature validation
 *   validateOptionalUploadedFile→ signature validation only when a file is present
 *
 * Validation stages:
 *   1. Extension allow-list  (rejects with 415 UNSUPPORTED_FILE_TYPE)
 *   2. Magic-byte detection   (JPEG / PNG / WebP / PDF / DOC / DOCX / XLSX / MD)
 *   3. Extension ↔ MIME reconciliation (canonicalizes mislabeled files)
 *
 * Every error carries a stable `code` and an HTTP `statusCode` consumed by
 * the global error handler.
 *
 * @module middlewares/upload
 */

import { TextDecoder } from "node:util";
import multer from "multer";

/** Maximum accepted upload size: 5 MB (mirrored by the Item schema). */
export const MAX_FILE_SIZE = 5 * 1024 * 1024;

/**
 * Extension allow-list: maps each accepted extension to its canonical MIME
 * type and the Cloudinary resource type it must be stored as
 * (`image` for pictures, `raw` for documents).
 */
const formats = new Map([
  [".jpg", { mimeType: "image/jpeg", resourceType: "image" }],
  [".jpeg", { mimeType: "image/jpeg", resourceType: "image" }],
  [".png", { mimeType: "image/png", resourceType: "image" }],
  [".webp", { mimeType: "image/webp", resourceType: "image" }],
  [".pdf", { mimeType: "application/pdf", resourceType: "raw" }],
  [".doc", { mimeType: "application/msword", resourceType: "raw" }],
  [
    ".docx",
    {
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      resourceType: "raw",
    },
  ],
  [".md", { mimeType: "text/markdown", resourceType: "raw" }],
  [
    ".xlsx",
    {
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      resourceType: "raw",
    },
  ],
]);

/**
 * Reverse mapping used to reconcile a detected MIME type with the canonical
 * extension(s) allowed for it.
 */
const extensionsByMimeType = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/webp", [".webp"]],
  ["application/pdf", [".pdf"]],
  ["application/msword", [".doc"]],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    [".docx"],
  ],
  ["text/markdown", [".md"]],
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    [".xlsx"],
  ],
]);

/**
 * Builds a plain `Error` carrying the HTTP status and stable code the
 * global error handler expects.
 *
 * @param {string} message - human-readable message
 * @param {string} code    - stable machine-readable code
 * @param {number} [statusCode=400] - HTTP status
 * @returns {Error & {statusCode: number, code: string}}
 */
function createUploadError(message, code, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

/**
 * Extracts the lower-cased file extension (including the dot) from the
 * original filename, or an empty string when none is present.
 *
 * @param {{originalname?: string}} file
 * @returns {string}
 */
function getFileExtension(file) {
  const originalName = String(file?.originalname || "").toLowerCase();
  return originalName.includes(".")
    ? originalName.slice(originalName.lastIndexOf("."))
    : "";
}

/**
 * Compares the leading bytes of a buffer against a known file signature.
 *
 * @param {Buffer} buffer    - file content
 * @param {Buffer} signature - expected magic bytes
 * @returns {boolean}
 */
function hasSignature(buffer, signature) {
  return buffer.length >= signature.length
    && buffer.subarray(0, signature.length).equals(signature);
}

/**
 * Parses the ZIP central directory (backwards scan for the End of Central
 * Directory record) and returns the set of entry names — the standard way
 * to fingerprint OOXML documents (`.docx`, `.xlsx`).
 *
 * Returns `null` when the buffer is not a structurally valid ZIP archive.
 *
 * @param {Buffer} buffer - raw file content
 * @returns {Set<string>|null} entry names, or null if not a valid ZIP
 */
function findZipEntries(buffer) {
  const endRecordSignature = 0x06054b50;
  const centralHeaderSignature = 0x02014b50;
  const localHeaderSignature = 0x04034b50;
  const minimumEndRecordLength = 22;
  const searchStart = Math.max(0, buffer.length - 65557);
  let endRecordOffset = -1;

  for (let offset = buffer.length - minimumEndRecordLength; offset >= searchStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === endRecordSignature) {
      endRecordOffset = offset;
      break;
    }
  }

  if (endRecordOffset < 0) {
    return null;
  }

  const entryCount = buffer.readUInt16LE(endRecordOffset + 10);
  const centralDirectorySize = buffer.readUInt32LE(endRecordOffset + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(endRecordOffset + 16);
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;

  if (
    entryCount === 0xffff
    || centralDirectorySize === 0xffffffff
    || centralDirectoryOffset === 0xffffffff
    || centralDirectoryEnd > endRecordOffset
  ) {
    return null;
  }

  const entries = new Set();
  let offset = centralDirectoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > centralDirectoryEnd
      || buffer.readUInt32LE(offset) !== centralHeaderSignature
    ) {
      return null;
    }

    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileNameStart = offset + 46;
    const nextOffset = fileNameStart + fileNameLength + extraLength + commentLength;

    if (
      nextOffset > centralDirectoryEnd
      || localHeaderOffset + 30 > buffer.length
      || buffer.readUInt32LE(localHeaderOffset) !== localHeaderSignature
    ) {
      return null;
    }

    entries.add(
      buffer.toString("utf8", fileNameStart, fileNameStart + fileNameLength)
    );
    offset = nextOffset;
  }

  return offset === centralDirectoryEnd ? entries : null;
}

/**
 * Determines whether a buffer is valid UTF-8 text without NUL bytes —
 * a strong signal that a `.md` file really contains Markdown text.
 *
 * @param {Buffer} buffer - raw file content
 * @returns {boolean}
 */
function isMarkdownText(buffer) {
  if (buffer.includes(0)) {
    return false;
  }

  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

/**
 * Content-based MIME detection (magic bytes), independent of the client
 * supplied filename or `Content-Type`.
 *
 * Detection order: JPEG → PNG → WebP → legacy DOC (OLE2) → PDF →
 * OOXML (DOCX / XLSX via ZIP entries) → Markdown (extension + text).
 *
 * @param {Buffer} buffer    - raw file content
 * @param {string} extension - file extension (used only for Markdown)
 * @returns {string|null} detected MIME type, or null when unrecognized
 */
function detectFileMimeType(buffer, extension) {
  if (
    buffer.length >= 3
    && buffer[0] === 0xff
    && buffer[1] === 0xd8
    && buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (hasSignature(buffer, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }

  if (
    buffer.length >= 12
    && buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }

  if (
    buffer.length >= 8
    && hasSignature(buffer, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
    && buffer.includes(Buffer.from("WordDocument", "ascii"))
  ) {
    return "application/msword";
  }

  if (
    buffer.subarray(0, 1024).includes(Buffer.from("%PDF-", "ascii"))
  ) {
    return "application/pdf";
  }

  const zipEntries = findZipEntries(buffer);
  if (zipEntries?.has("[Content_Types].xml")) {
    if (zipEntries.has("word/document.xml")) {
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }

    if (zipEntries.has("xl/workbook.xml")) {
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }
  }

  if (extension === ".md" && isMarkdownText(buffer)) {
    return "text/markdown";
  }

  return null;
}

/**
 * Stage 1 — rejects files whose extension is not in the allow-list.
 *
 * @param {{originalname?: string}} file
 * @throws {Error} 415 UNSUPPORTED_FILE_TYPE
 */
function validateFileExtension(file) {
  if (!formats.has(getFileExtension(file))) {
    throw createUploadError(
      "Unsupported file type. Allowed formats: JPEG, JPG, PNG, WebP, PDF, DOC, DOCX, MD, and XLSX.",
      "UNSUPPORTED_FILE_TYPE",
      415
    );
  }
}

/**
 * Stage 2 & 3 — verifies the file really is what its extension claims:
 * detects the MIME from magic bytes, then reconciles the extension
 * (canonicalizing mislabeled filenames) and stamps `file.mimetype` and
 * `file.resourceType` so the controller uploads with the right settings.
 *
 * @param {{buffer?: Buffer, originalname?: string}} file - mutated in place
 * @throws {Error} FILE_REQUIRED / INVALID_FILE_SIGNATURE (400)
 */
function validateFileSignature(file) {
  const buffer = file?.buffer;

  if (!buffer || buffer.length === 0) {
    throw createUploadError("A file is required.", "FILE_REQUIRED");
  }

  const extension = getFileExtension(file);
  const detectedMimeType = detectFileMimeType(buffer, extension);

  if (!detectedMimeType) {
    throw createUploadError(
      "File content does not match a supported image or document format.",
      "INVALID_FILE_SIGNATURE"
    );
  }

  const acceptedExtensions = extensionsByMimeType.get(detectedMimeType);
  if (!acceptedExtensions.includes(extension)) {
    const canonicalExtension = acceptedExtensions[0];
    file.originalname = `${file.originalname.slice(0, -extension.length)}${canonicalExtension}`;
  }

  file.mimetype = detectedMimeType;
  file.resourceType = formats.get(acceptedExtensions[0]).resourceType;
}

// Files are buffered in memory so they can be streamed straight to
// Cloudinary without touching the filesystem.
const storage = multer.memoryStorage();

// Extension allow-list gate; runs before the file is buffered.
const fileFilter = (_req, file, callback) => {
  try {
    validateFileExtension(file);
    callback(null, true);
  } catch (error) {
    callback(error);
  }
};

/**
 * Configured Multer instance: in-memory storage, single file, 5 MB cap.
 * The upload field must be named `file`.
 */
export const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
  },
  fileFilter,
});

/** Multer middleware accepting exactly one field named `file`. */
export const uploadSingleFile = upload.single("file");

/**
 * Required-file middleware: rejects the request when no file was attached,
 * otherwise runs full signature validation.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} _res
 * @param {import("express").NextFunction} next
 * @returns {void}
 */
export function validateUploadedFile(req, _res, next) {
  if (!req.file) {
    return next(createUploadError("A file is required.", "FILE_REQUIRED"));
  }

  try {
    validateFileSignature(req.file);
    return next();
  } catch (error) {
    return next(error);
  }
}

/**
 * Optional-file middleware: used by `PUT /api/items/:id` where the file is
 * only replaced when one is sent. Skips validation entirely when absent.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} _res
 * @param {import("express").NextFunction} next
 * @returns {void}
 */
export function validateOptionalUploadedFile(req, _res, next) {
  if (!req.file) {
    return next();
  }

  try {
    validateFileSignature(req.file);
    return next();
  } catch (error) {
    return next(error);
  }
}
