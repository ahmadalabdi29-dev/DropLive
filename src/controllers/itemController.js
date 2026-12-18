/**
 * DropLive Backend — Item Controller (CRUD + Realtime)
 * ====================================================
 *
 * Implements the complete file-management lifecycle:
 *
 *   POST   /api/items      → upload file (Cloudinary), attach quote, notify
 *   GET    /api/items      → newest-first listing
 *   GET    /api/items/:id  → single item
 *   PUT    /api/items/:id  → edit metadata and/or replace the file
 *   DELETE /api/items/:id  → delete remote asset, then the document
 *
 * Cross-cutting behaviour handled here:
 *   - input validation (title / description bounds, ObjectId format)
 *   - compensating cleanup: if the database write fails after an upload,
 *     the freshly uploaded Cloudinary asset is removed so no orphans remain;
 *     on replacement the old asset is deleted only after the new one is safe
 *   - quote fetch and e-mail notification are best-effort and never fail
 *     the primary operation
 *   - Socket.IO broadcasts after every successful mutation
 *   - `formatItemSafely` guarantees the response always renders, even if
 *     a signed download URL cannot be generated
 *
 * Handlers are wrapped with `asyncHandler`; every failure is thrown as an
 * `ApiError` with a stable `code` consumed by the global error handler.
 *
 * @module controllers/itemController
 */

import { StatusCodes } from "http-status-codes";
import mongoose from "mongoose";
import Item from "../models/Item.js";
import ApiError from "../utils/ApiError.js";
import { sendSuccess } from "../utils/apiResponse.js";
import asyncHandler from "../middlewares/asyncHandler.js";

export class ItemController {
  /**
   * Dependencies are injected (constructor injection) so tests can supply
   * in-memory fakes for the model and the three services.
   *
   * @param {{itemModel?: *, cloudinaryService?: *, integrationService?: *, socketService?: *}} [services]
   */
  constructor(services = {}) {
    this.ItemModel = services.itemModel || Item;
    this.cloudinaryService = services.cloudinaryService || null;
    this.integrationService = services.integrationService || null;
    this.socketService = services.socketService || null;
  }

  /**
   * Adds a signed download URL to raw (document) assets. Image assets and
   * assets that already carry an attachment URL are returned untouched.
   *
   * @param {object} item - stored item (document or plain object)
   * @returns {object} item shaped for the API response
   * @throws {ApiError} 500 FILE_DOWNLOAD_LINK_UNAVAILABLE when the service is missing
   */
  formatItemForResponse(item) {
    const itemData = typeof item?.toObject === "function"
      ? item.toObject()
      : item;

    if (
      itemData?.fileResourceType !== "raw"
      || itemData.fileUrl?.includes("/fl_attachment:")
    ) {
      return item;
    }

    if (typeof this.cloudinaryService?.getDownloadUrl !== "function") {
      throw ApiError.internal(
        "File download link service is unavailable.",
        "FILE_DOWNLOAD_LINK_UNAVAILABLE"
      );
    }

    return {
      ...itemData,
      fileUrl: this.cloudinaryService.getDownloadUrl(
        itemData.fileUrl,
        itemData.publicId,
        itemData.fileName,
        itemData.fileResourceType
      ),
    };
  }

  /**
   * Non-throwing variant of `formatItemForResponse`: if URL generation
   * fails, the stored data is returned as-is so a formatting problem can
   * never break a listing or a detail response.
   *
   * @param {object} item
   * @returns {object}
   */
  formatItemSafely(item) {
    try {
      return this.formatItemForResponse(item);
    } catch (error) {
      console.error("Failed to format item response; using stored data instead.", {
        code: error?.code || "ITEM_FORMAT_FAILED",
        name: error?.name || "Error",
      });
      return item;
    }
  }

  /**
   * POST /api/items — creates a new item from an uploaded file.
   *
   * Flow: validate input → upload to Cloudinary → fetch quote (best-effort)
   * → persist to MongoDB → clean up the asset if the insert fails → send
   * notification (best-effort) → broadcast `item_created` → 201.
   *
   * @param {import("express").Request} req  - multipart body: title, description?, file
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 201 with the created item
   * @throws {ApiError} 400 validation / 500 storage or persistence failures
   */
  createItem = asyncHandler(async (req, res) => {
    // Cloudinary is configured lazily; fail fast with a clear code when the
    // service cannot be initialized.
    if (!this.cloudinaryService) {
      throw ApiError.internal(
        "Cloudinary service is unavailable.",
        "CLOUDINARY_SERVICE_UNAVAILABLE"
      );
    }

    const title = typeof req.body?.title === "string"
      ? req.body.title.trim()
      : "";
    const description = typeof req.body?.description === "string"
      ? req.body.description.trim()
      : "";

    if (!title) {
      throw ApiError.badRequest(
        "Title is required.",
        "TITLE_REQUIRED"
      );
    }

    if (title.length > 120) {
      throw ApiError.badRequest(
        "Title cannot exceed 120 characters.",
        "TITLE_TOO_LONG"
      );
    }

    if (description.length > 1000) {
      throw ApiError.badRequest(
        "Description cannot exceed 1000 characters.",
        "DESCRIPTION_TOO_LONG"
      );
    }

    if (!req.file) {
      throw ApiError.badRequest(
        "A file is required.",
        "FILE_REQUIRED"
      );
    }

    let uploadedAsset = null;

    try {
      uploadedAsset = await this.cloudinaryService.uploadBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.resourceType
      );
    } catch (error) {
      throw ApiError.internal(
        "File upload failed.",
        "FILE_UPLOAD_FAILED",
        { cause: error.message }
      );
    }

    // Optional enrichment: the quote is attached as `extraData` but a
    // provider outage must not block the upload.
    let extraData = null;

    if (!this.integrationService) {
      console.error("Quote integration service is unavailable.");
    } else {
      try {
        extraData = await this.integrationService.getInspirationalQuote();
      } catch (integrationError) {
        console.error("Quote integration failed during item creation.", {
          code: integrationError?.code || "QUOTE_INTEGRATION_FAILED",
          name: integrationError?.name || "Error",
        });
      }
    }

    // Persist the item. On failure the just-uploaded Cloudinary asset is
    // removed first (compensating action), then the error is mapped to a
    // structured ApiError.
    let item;

    try {
      item = await this.ItemModel.create({
        title,
        description,
        fileUrl: uploadedAsset.secureUrl,
        publicId: uploadedAsset.publicId,
        fileType: req.file.mimetype,
        fileResourceType: uploadedAsset.resourceType || req.file.resourceType,
        fileName: req.file.originalname,
        fileSize: req.file.size,
        extraData,
      });
    } catch (error) {
      try {
        await this.cloudinaryService.deleteAsset(
          uploadedAsset.publicId,
          uploadedAsset.resourceType || req.file.resourceType
        );
      } catch (cleanupError) {
        console.error(
          "Failed to clean up newly uploaded Cloudinary asset:",
          { publicId: uploadedAsset.publicId, resourceType: uploadedAsset.resourceType || req.file.resourceType, error: cleanupError }
        );
      }

      if (error?.name === "ValidationError") {
        const details = Object.values(error.errors).map((validationError) => ({
          field: validationError.path,
          message: validationError.message,
        }));

        throw ApiError.badRequest(
          "Invalid item data.",
          "VALIDATION_ERROR",
          details
        );
      }

      throw ApiError.internal(
        "Failed to create item.",
        "ITEM_CREATE_FAILED"
      );
    }

    if (typeof this.integrationService?.sendUploadNotification === "function") {
      try {
        await this.integrationService.sendUploadNotification(item);
      } catch (notificationError) {
        console.error("Email notification failed after item creation.", {
          code: notificationError?.code || "EMAIL_NOTIFICATION_FAILED",
          name: notificationError?.name || "Error",
        });
      }
    } else {
      console.error("Email notification service is unavailable.");
    }

    const responseItem = this.formatItemSafely(item);

    if (this.socketService) {
      this.socketService.broadcastItemCreated(responseItem);
    }

    return sendSuccess(
      res,
      StatusCodes.CREATED,
      "Item created successfully.",
      responseItem
    );
  });

  /**
   * GET /api/items — returns every item, newest first.
   *
   * @param {import("express").Request} _req
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with { items, count }
   */
  getAllItems = asyncHandler(async (req, res) => {
    const items = await this.ItemModel.find({})
      .sort({ createdAt: -1 })
      .lean();
    const responseItems = items.map((item) => this.formatItemSafely(item));

    return sendSuccess(
      res,
      StatusCodes.OK,
      "Items retrieved successfully.",
      {
        items: responseItems,
        count: responseItems.length,
      }
    );
  });

  /**
   * GET /api/items/:id — returns a single item by its MongoDB id.
   *
   * @param {import("express").Request} req  - `params.id`
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with the item
   * @throws {ApiError} 400 INVALID_ITEM_ID / 404 ITEM_NOT_FOUND
   */
  getItemById = asyncHandler(async (req, res) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      throw ApiError.badRequest(
        "Invalid MongoDB item ID.",
        "INVALID_ITEM_ID"
      );
    }

    const item = await this.ItemModel.findById(id).lean();

    if (!item) {
      throw ApiError.notFound(
        "Item not found.",
        "ITEM_NOT_FOUND"
      );
    }

    return sendSuccess(
      res,
      StatusCodes.OK,
      "Item retrieved successfully.",
      this.formatItemSafely(item)
    );
  });

  /**
   * PUT /api/items/:id — updates metadata and optionally replaces the file.
   *
   * When a new file is sent it is uploaded first; only after the database
   * update succeeds is the previous Cloudinary asset deleted, so a failed
   * update never leaves the item without its file. Failures after an upload
   * trigger a compensating delete of the new asset.
   *
   * @param {import("express").Request} req  - `params.id` + body + optional `file`
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with the updated item
   * @throws {ApiError} 400 validation / 404 ITEM_NOT_FOUND / 500 storage failures
   */
  updateItem = asyncHandler(async (req, res) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      throw ApiError.badRequest(
        "Invalid MongoDB item ID.",
        "INVALID_ITEM_ID"
      );
    }

    const existingItem = await this.ItemModel.findById(id);

    if (!existingItem) {
      throw ApiError.notFound(
        "Item not found.",
        "ITEM_NOT_FOUND"
      );
    }

    const title = typeof req.body?.title === "string"
      ? req.body.title.trim()
      : existingItem.title;
    const description = typeof req.body?.description === "string"
      ? req.body.description.trim()
      : existingItem.description || "";

    if (!title) {
      throw ApiError.badRequest(
        "Title is required.",
        "TITLE_REQUIRED"
      );
    }

    if (title.length > 120) {
      throw ApiError.badRequest(
        "Title cannot exceed 120 characters.",
        "TITLE_TOO_LONG"
      );
    }

    if (description.length > 1000) {
      throw ApiError.badRequest(
        "Description cannot exceed 1000 characters.",
        "DESCRIPTION_TOO_LONG"
      );
    }

    let uploadedAsset = null;
    // Only metadata is touched until a replacement file is provided.
    let updateData = {
      title,
      description,
    };

    if (req.file) {
      if (!this.cloudinaryService) {
        throw ApiError.internal(
          "Cloudinary service is unavailable.",
          "CLOUDINARY_SERVICE_UNAVAILABLE"
        );
      }

      try {
        uploadedAsset = await this.cloudinaryService.uploadBuffer(
          req.file.buffer,
          req.file.originalname,
          req.file.resourceType
        );
      } catch (error) {
        throw ApiError.internal(
          "File upload failed.",
          "FILE_UPLOAD_FAILED",
          { cause: error.message }
        );
      }

      updateData = {
        ...updateData,
        fileUrl: uploadedAsset.secureUrl,
        publicId: uploadedAsset.publicId,
        fileType: req.file.mimetype,
        fileResourceType: uploadedAsset.resourceType || req.file.resourceType,
        fileName: req.file.originalname,
        fileSize: req.file.size,
      };
    }

    let updatedItem;

    try {
      updatedItem = await this.ItemModel.findByIdAndUpdate(
        id,
        updateData,
        { new: true, runValidators: true }
      );

      if (!updatedItem) {
        throw ApiError.notFound(
          "Item not found.",
          "ITEM_NOT_FOUND"
        );
      }
    } catch (error) {
      if (uploadedAsset) {
        try {
          await this.cloudinaryService.deleteAsset(
            uploadedAsset.publicId,
            uploadedAsset.resourceType || req.file.resourceType
          );
        } catch (cleanupError) {
          console.error(
            "Failed to clean up replacement Cloudinary asset:",
            { publicId: uploadedAsset.publicId, resourceType: uploadedAsset.resourceType || req.file.resourceType, error: cleanupError }
          );
        }
      }

      if (error?.name === "ValidationError") {
        const details = Object.values(error.errors).map((validationError) => ({
          field: validationError.path,
          message: validationError.message,
        }));

        throw ApiError.badRequest(
          "Invalid item data.",
          "VALIDATION_ERROR",
          details
        );
      }

      if (error instanceof ApiError) {
        throw error;
      }

      throw ApiError.internal(
        "Failed to update item.",
        "ITEM_UPDATE_FAILED"
      );
    }

    // Delete the previous remote asset only after the new file is safely
    // stored and the document has been updated.
    if (uploadedAsset && existingItem.publicId !== uploadedAsset.publicId) {
      try {
        await this.cloudinaryService.deleteAsset(
          existingItem.publicId,
          existingItem.fileResourceType || "image"
        );
      } catch (cleanupError) {
        console.error(
          "Old Cloudinary asset cleanup failed:",
          { publicId: existingItem.publicId, resourceType: existingItem.fileResourceType || "image", error: cleanupError }
        );
      }
    }

    const responseItem = this.formatItemSafely(updatedItem);

    if (this.socketService) {
      this.socketService.broadcastItemUpdated(responseItem);
    }

    return sendSuccess(
      res,
      StatusCodes.OK,
      "Item updated successfully.",
      responseItem
    );
  });

  /**
   * DELETE /api/items/:id — removes the Cloudinary asset first, then the
   * document, so no orphaned remote files remain. The database delete is
   * attempted even when the document lookup must be repeated, and a
   * failure between the two steps surfaces as a dedicated code
   * (`ITEM_DELETE_FAILED`) because the remote asset is already gone.
   *
   * @param {import("express").Request} req  - `params.id`
   * @param {import("express").Response} res
   * @returns {Promise<import("express").Response>} 200 with { id, publicId }
   * @throws {ApiError} 400 INVALID_ITEM_ID / 404 ITEM_NOT_FOUND / 500 cleanup failures
   */
  deleteItem = asyncHandler(async (req, res) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      throw ApiError.badRequest(
        "Invalid MongoDB item ID.",
        "INVALID_ITEM_ID"
      );
    }

    if (!this.cloudinaryService) {
      throw ApiError.internal(
        "Cloudinary service is unavailable.",
        "CLOUDINARY_SERVICE_UNAVAILABLE"
      );
    }

    const existingItem = await this.ItemModel.findById(id);

    if (!existingItem) {
      throw ApiError.notFound(
        "Item not found.",
        "ITEM_NOT_FOUND"
      );
    }

    // Order matters: remote asset first (idempotent, can be retried),
    // document second. If the document delete fails afterwards the error
    // explicitly reports that the asset is already gone.
    try {
      await this.cloudinaryService.deleteAsset(
        existingItem.publicId,
        existingItem.fileResourceType || "image"
      );
    } catch (error) {
      throw ApiError.internal(
        "Failed to delete Cloudinary asset.",
        "CLOUDINARY_DELETE_FAILED",
        { publicId: existingItem.publicId, cause: error.message }
      );
    }

    try {
      const deletedItem = await this.ItemModel.findByIdAndDelete(id);

      if (!deletedItem) {
        throw ApiError.notFound(
          "Item not found.",
          "ITEM_NOT_FOUND"
        );
      }
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }

      throw ApiError.internal(
        "Cloudinary asset deleted but MongoDB document deletion failed.",
        "ITEM_DELETE_FAILED",
        { publicId: existingItem.publicId, cause: error.message }
      );
    }

    if (this.socketService) {
      this.socketService.broadcastItemDeleted(existingItem._id);
    }

    return sendSuccess(
      res,
      StatusCodes.OK,
      "Item deleted successfully.",
      {
        id: existingItem._id,
        publicId: existingItem.publicId,
      }
    );
  });
}

export default ItemController;
