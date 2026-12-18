/**
 * DropLive Backend — Health Routes
 * ================================
 *
 * Mounts the readiness probe under `/api/health`.
 *
 *   GET /api/health → 200 { status, environment, database }
 *
 * @module routes/healthRoutes
 */

import { Router } from "express";
import HealthController from "../controllers/healthController.js";

const router = Router();
const healthController = new HealthController();

/** GET /api/health — liveness/readiness payload for monitors and the UI. */
router.get("/", healthController.getHealth);

export default router;
