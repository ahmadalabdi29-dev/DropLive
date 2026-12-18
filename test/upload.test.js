import assert from "node:assert/strict";
import { once } from "node:events";
import { test, before, after } from "node:test";
import express from "express";
import {
  MAX_FILE_SIZE,
  uploadSingleFile,
  validateUploadedFile,
} from "../src/middlewares/upload.js";
import errorHandler from "../src/middlewares/errorHandler.js";

const app = express();
app.post(
  "/upload",
  uploadSingleFile,
  validateUploadedFile,
  (req, res) => {
    res.status(200).json({
      success: true,
      message: "File validation passed.",
      data: {
        fileName: req.file.originalname,
        fileType: req.file.mimetype,
        fileResourceType: req.file.resourceType,
        fileSize: req.file.size,
      },
    });
  }
);
app.use(errorHandler);

let server;
let baseUrl;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

const imageFixtures = [
  {
    fileName: "photo.jpg",
    mimeType: "image/jpeg",
    expectedMimeType: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
  },
  {
    fileName: "photo.jpeg",
    mimeType: "image/jpeg",
    expectedMimeType: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
  },
  {
    fileName: "photo.png",
    mimeType: "image/png",
    expectedMimeType: "image/png",
    bytes: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
      "base64"
    ),
  },
  {
    fileName: "photo.webp",
    mimeType: "image/webp",
    expectedMimeType: "image/webp",
    bytes: Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x04, 0x00,
      0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]),
  },
  {
    fileName: "photo.png",
    mimeType: "application/octet-stream",
    expectedMimeType: "image/png",
    bytes: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
      "base64"
    ),
  },
  {
    fileName: "photo.jpg",
    mimeType: "image/jpg",
    expectedMimeType: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
  },
];

const documentFixtures = [
  {
    fileName: "document.pdf",
    mimeType: "application/pdf",
    bytes: Buffer.from("%PDF-1.7\nPDF document fixture"),
  },
  {
    fileName: "document.doc",
    mimeType: "application/msword",
    bytes: Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.from("WordDocument"),
    ]),
  },
  {
    fileName: "document.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes: createZipFixture(["[Content_Types].xml", "word/document.xml"]),
  },
  {
    fileName: "notes.md",
    mimeType: "text/markdown",
    bytes: Buffer.from("# DropLive notes\n\nA Markdown document.\n", "utf8"),
  },
  {
    fileName: "sheet.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    bytes: createZipFixture(["[Content_Types].xml", "xl/workbook.xml"]),
  },
];

function crc32(buffer) {
  let checksum = 0xffffffff;

  for (const byte of buffer) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
    }
  }

  return (checksum ^ 0xffffffff) >>> 0;
}

function createZipFixture(fileNames) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const fileName of fileNames) {
    const name = Buffer.from(fileName, "utf8");
    const contents = Buffer.from("<fixture/>", "utf8");
    const checksum = crc32(contents);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(contents.length, 18);
    localHeader.writeUInt32LE(contents.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localParts.push(localHeader, name, contents);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(contents.length, 20);
    centralHeader.writeUInt32LE(contents.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, name);

    localOffset += localHeader.length + name.length + contents.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(fileNames.length, 8);
  endRecord.writeUInt16LE(fileNames.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);

  return Buffer.concat([...localParts, centralDirectory, endRecord]);
}

async function postFile(fileName, mimeType, bytes) {
  const formData = new FormData();
  formData.append("file", new Blob([bytes], { type: mimeType }), fileName);
  return fetch(`${baseUrl}/upload`, {
    method: "POST",
    body: formData,
  });
}

test("valid JPEG, PNG, and WebP content passes with canonical MIME types", async () => {
  assert.deepEqual(
    imageFixtures[2].bytes.subarray(0, 8),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  );

  for (const fixture of imageFixtures) {
    const response = await postFile(
      fixture.fileName,
      fixture.mimeType,
      fixture.bytes
    );
    const body = await response.json();

    assert.equal(response.status, 200, fixture.fileName);
    assert.equal(body.success, true);
    assert.equal(body.data.fileType, fixture.expectedMimeType);
    assert.equal(body.data.fileResourceType, "image");
  }
});

test("PDF, Word, Markdown, and XLSX documents pass with raw Cloudinary types", async () => {
  for (const fixture of documentFixtures) {
    const response = await postFile(
      fixture.fileName,
      fixture.mimeType,
      fixture.bytes
    );
    const body = await response.json();

    assert.equal(response.status, 200, fixture.fileName);
    assert.equal(body.success, true);
    assert.equal(body.data.fileType, fixture.mimeType);
    assert.equal(body.data.fileResourceType, "raw");
  }
});

test("supported image content is normalized when its extension or MIME is mislabeled", async () => {
  const mismatchedMimeResponse = await postFile(
    "photo.png",
    "image/jpeg",
    imageFixtures[2].bytes
  );
  const mismatchedMimeBody = await mismatchedMimeResponse.json();
  assert.equal(mismatchedMimeResponse.status, 200);
  assert.equal(mismatchedMimeBody.data.fileType, "image/png");

  const mislabeledWebpResponse = await postFile(
    "photo.png",
    "image/png",
    imageFixtures[3].bytes
  );
  const mislabeledWebpBody = await mislabeledWebpResponse.json();
  assert.equal(mislabeledWebpResponse.status, 200);
  assert.equal(mislabeledWebpBody.data.fileType, "image/webp");
  assert.equal(mislabeledWebpBody.data.fileName, "photo.webp");
});

test("unsupported extensions and invalid signatures are rejected", async () => {
  const unsupportedResponse = await postFile(
    "animation.gif",
    "image/gif",
    Buffer.from("GIF89a")
  );
  const unsupportedBody = await unsupportedResponse.json();
  assert.equal(unsupportedResponse.status, 415);
  assert.equal(unsupportedBody.success, false);
  assert.equal(unsupportedBody.data, null);

  const signatureResponse = await postFile(
    "photo.png",
    "image/png",
    Buffer.from("not a PNG image")
  );
  const signatureBody = await signatureResponse.json();
  assert.equal(signatureResponse.status, 400);
  assert.equal(signatureBody.success, false);
  assert.match(signatureBody.message, /supported image or document format/i);
  assert.equal(signatureBody.data, null);

  const malformedDocxResponse = await postFile(
    "document.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    Buffer.from("not a ZIP-based Word document")
  );
  const malformedDocxBody = await malformedDocxResponse.json();
  assert.equal(malformedDocxResponse.status, 400);
  assert.equal(malformedDocxBody.success, false);
  assert.equal(malformedDocxBody.data, null);
});

test("files over the 5MB limit are rejected", async () => {
  const oversizedBytes = Buffer.concat([
    imageFixtures[2].bytes,
    Buffer.alloc(MAX_FILE_SIZE),
  ]);
  const response = await postFile(
    "oversized.png",
    "image/png",
    oversizedBytes
  );
  const body = await response.json();

  assert.equal(response.status, 413);
  assert.equal(body.success, false);
  assert.equal(body.message, "File size cannot exceed 5 MB.");
  assert.equal(body.data, null);
});
