/**
 * DropLive Backend — Integration Routes
 * =====================================
 *
 * Mounts the external-provider endpoints under `/api/integrations`.
 *
 *   GET /api/integrations/quote → normalized inspirational quote
 *
 * @module routes/integrationRoutes
 */

import { Router } from "express";
import { IntegrationController } from "../controllers/integrationController.js";

const router = Router();

// Controllers are stateless here; the default service is used directly.
const integrationController = new IntegrationController();

/** GET /api/integrations/quote — 200 on success, 502/504 when the provider fails. */
router.get("/quote", integrationController.getQuote);

export default router;
