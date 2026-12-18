/**
 * DropLive Backend — Item Routes
 * ==============================
 *
 * Mounts the item CRUD endpoints and wires their middleware chain:
 *
 *   POST   /            upload.single("file") → signature validation → createItem
 *   GET    /            getAllItems
 *   GET    /:id         getItemById
 *   PUT    /:id         upload.single("file") → optional validation → updateItem
 *   DELETE /:id         deleteItem
 *
 * The controller receives its three collaborators (Cloudinary, integrations,
 * Socket.IO) via constructor injection so tests can substitute fakes.
 *
 * @module routes/itemRoutes
 */

import { Router } from "express";
import { ItemController } from "../controllers/itemController.js";
import cloudinaryService from "../services/cloudinaryService.js";
import integrationService from "../services/integrationService.js";
import socketService from "../services/socketService.js";
import {
  uploadSingleFile,
  validateOptionalUploadedFile,
  validateUploadedFile,
} from "../middlewares/upload.js";

const router = Router();

// --- Dependency wiring -----------------------------------------------------
const itemController = new ItemController({
  cloudinaryService,
  integrationService,
  socketService,
});

// --- Endpoints -------------------------------------------------------------

/** POST /api/items — multipart upload: field `file` + title/description. */
router.post(
  "/",
  uploadSingleFile,
  validateUploadedFile,
  itemController.createItem
);

/** GET /api/items — newest-first listing. */
router.get("/", itemController.getAllItems);

/** GET /api/items/:id — single item (404 when the id does not exist). */
router.get("/:id", itemController.getItemById);

/** PUT /api/items/:id — metadata edit with optional file replacement. */
router.put(
  "/:id",
  uploadSingleFile,
  validateOptionalUploadedFile,
  itemController.updateItem
);

/** DELETE /api/items/:id — removes the asset and the document. */
router.delete("/:id", itemController.deleteItem);

export default router;
