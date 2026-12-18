/**
 * DropLive Backend — Item Model
 * =============================
 *
 * Mongoose schema for uploaded files. One document represents one asset
 * stored in Cloudinary plus its metadata and the optional external quote
 * fetched at creation time (`extraData`).
 *
 * Design notes:
 *   - `fileUrl` / `publicId` keep the Cloudinary and DB records in sync
 *     so replacement and deletion can clean up remote assets.
 *   - `fileResourceType` drives Cloudinary `resource_type` (`image` vs `raw`).
 *   - `fileSize` is capped at 5 MB, mirroring the upload middleware limit.
 *   - A unique index on `publicId` prevents duplicate references to the
 *     same remote asset; `createdAt` is indexed for the sorted listing.
 *
 * @module models/Item
 */

import mongoose from "mongoose";

const itemSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
      maxlength: [120, "Title cannot exceed 120 characters"],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [1000, "Description cannot exceed 1000 characters"],
      default: "",
    },
    fileUrl: {
      type: String,
      required: [true, "File URL is required"],
      trim: true,
    },
    publicId: {
      type: String,
      required: [true, "Cloudinary public ID is required"],
      trim: true,
    },
    fileType: {
      type: String,
      required: [true, "File MIME type is required"],
      trim: true,
      lowercase: true,
    },
    fileResourceType: {
      type: String,
      enum: ["image", "raw"],
      default: "image",
      required: true,
    },
    fileName: {
      type: String,
      required: [true, "Original file name is required"],
      trim: true,
      maxlength: [255, "File name cannot exceed 255 characters"],
    },
    fileSize: {
      type: Number,
      required: [true, "File size is required"],
      min: [1, "File size must be greater than zero"],
      max: [5 * 1024 * 1024, "File size cannot exceed 5 MB"],
    },
    extraData: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    // Newest-first item listing (GET /api/items).
    timestamps: true,
    collection: "items",
  }
);

// --- Indexes --------------------------------------------------------------
itemSchema.index({ createdAt: -1 });
itemSchema.index({ publicId: 1 }, { unique: true });

// Reuse the model when it already exists so hot-reload (nodemon) and test
// workers do not trigger Mongoose's "OverwriteModelError".
const Item = mongoose.models.Item || mongoose.model("Item", itemSchema);

export default Item;
