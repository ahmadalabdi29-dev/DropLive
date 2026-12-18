import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import { v2 as cloudinary } from "cloudinary";
import { CloudinaryService } from "../src/services/cloudinaryService.js";

test("Cloudinary uploads and deletes document assets as raw resources", async () => {
  const previousEnvironment = {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  };
  const originalUploadStream = cloudinary.uploader.upload_stream;
  const originalDestroy = cloudinary.uploader.destroy;
  const uploadOptions = [];
  const deleteOptions = [];
  process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
  process.env.CLOUDINARY_API_KEY = "test-key";
  process.env.CLOUDINARY_API_SECRET = "test-secret";

  cloudinary.uploader.upload_stream = (options, callback) => {
    uploadOptions.push(options);
    return new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
      final(done) {
        callback(null, {
          secure_url: "https://res.cloudinary.com/test/raw/file.pdf",
          public_id: "DropLive/file.pdf",
          version: 123,
          format: "pdf",
          bytes: 16,
          resource_type: options.resource_type,
        });
        done();
      },
    });
  };
  cloudinary.uploader.destroy = async (_publicId, options) => {
    deleteOptions.push(options);
    return { result: "ok" };
  };

  try {
    const service = new CloudinaryService();
    const uploaded = await service.uploadBuffer(
      Buffer.from("%PDF-1.7 fixture"),
      "document.pdf",
      "raw"
    );
    await service.deleteAsset(uploaded.publicId, uploaded.resourceType);

    assert.equal(uploadOptions[0].resource_type, "raw");
    assert.equal(uploadOptions[0].filename_override, "document.pdf");
    assert.equal(uploaded.resourceType, "raw");
    assert.match(uploaded.secureUrl, /s--[A-Za-z0-9_-]+--\/fl_attachment\/v123/);
    assert.match(uploaded.secureUrl, /v123\/DropLive\/file\.pdf/);
    assert.equal(deleteOptions[0].resource_type, "raw");

    const existingAssetUrl = service.getDownloadUrl(
      "https://res.cloudinary.com/test-cloud/raw/upload/v456/DropLive/legacy",
      "DropLive/legacy",
      "Rate Limiting.pdf"
    );
    assert.match(existingAssetUrl, /s--[A-Za-z0-9_-]+--\/fl_attachment\/v456/);
    assert.match(existingAssetUrl, /v456\/DropLive\/legacy/);
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
    cloudinary.uploader.destroy = originalDestroy;

    if (previousEnvironment.cloudName === undefined) {
      delete process.env.CLOUDINARY_CLOUD_NAME;
    } else {
      process.env.CLOUDINARY_CLOUD_NAME = previousEnvironment.cloudName;
    }

    if (previousEnvironment.apiKey === undefined) {
      delete process.env.CLOUDINARY_API_KEY;
    } else {
      process.env.CLOUDINARY_API_KEY = previousEnvironment.apiKey;
    }

    if (previousEnvironment.apiSecret === undefined) {
      delete process.env.CLOUDINARY_API_SECRET;
    } else {
      process.env.CLOUDINARY_API_SECRET = previousEnvironment.apiSecret;
    }
  }
});