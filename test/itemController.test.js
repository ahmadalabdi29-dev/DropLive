import assert from "node:assert/strict";
import { test } from "node:test";
import { ItemController } from "../src/controllers/itemController.js";

function createResponseRecorder() {
  return {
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
}

test("item list returns named attachment URLs for existing raw assets", async () => {
  const rawItem = {
    fileUrl: "https://res.cloudinary.com/test/raw/upload/v123/DropLive/file",
    publicId: "DropLive/file",
    fileName: "Rate Limiting.pdf",
    fileResourceType: "raw",
  };
  const controller = new ItemController({
    itemModel: {
      find() {
        return {
          sort() {
            return {
              async lean() {
                return [rawItem];
              },
            };
          },
        };
      },
    },
    cloudinaryService: {
      getDownloadUrl(fileUrl, publicId, fileName, resourceType) {
        assert.equal(fileUrl, rawItem.fileUrl);
        assert.equal(publicId, rawItem.publicId);
        assert.equal(fileName, rawItem.fileName);
        assert.equal(resourceType, "raw");
        return "https://res.cloudinary.com/test/raw/upload/fl_attachment:Rate%20Limiting.pdf/v123/DropLive/file";
      },
    },
  });
  const response = createResponseRecorder();

  await controller.getAllItems({}, response, (error) => {
    throw error;
  });

  assert.equal(response.statusCode, 200);
  assert.equal(
    response.body.data.items[0].fileUrl,
    "https://res.cloudinary.com/test/raw/upload/fl_attachment:Rate%20Limiting.pdf/v123/DropLive/file"
  );
});
