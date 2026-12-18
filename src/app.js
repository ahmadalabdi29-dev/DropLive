/**
 * DropLive Backend — Express Application Factory
 * ==============================================
 *
 * Assembles the full middleware stack and mounts every API router.
 * The middleware pipeline is intentionally ordered:
 *
 *   1. Helmet          → security response headers / CSP
 *   2. CORS            → cross-origin access for the allowed frontend origins
 *   3. Body parsers    → JSON and URL-encoded request bodies
 *   4. Morgan          → request logging in development
 *   5. Rate limiter    → 100 requests / 15 minutes per IP on `/api`
 *   6. Static assets   → serves the `public/` directory (frontend build)
 *   7. Routers         → /api/health, /api/items, /api/integrations
 *   8. notFound        → 404 handler for unmatched routes
 *   9. errorHandler    → terminal error middleware (always last)
 *
 * @module app
 */

import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { rateLimit } from "express-rate-limit";
import { StatusCodes } from "http-status-codes";
import path from "path";
import { fileURLToPath } from "url";
import itemRoutes from "./routes/itemRoutes.js";
import integrationRoutes from "./routes/integrationRoutes.js";
import healthRoutes from "./routes/healthRoutes.js";
import notFound from "./middlewares/notFound.js";
import errorHandler from "./middlewares/errorHandler.js";
import { sendError } from "./utils/apiResponse.js";
import { getAllowedOrigins } from "./config/allowedOrigins.js";

const app = express();
const allowedOrigins = getAllowedOrigins();

// ES module equivalent of CommonJS `__dirname`.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDirectory = path.resolve(__dirname, "../public");

// Behind a reverse proxy (nginx / load balancer) the client IP must be
// resolved from `X-Forwarded-For`, otherwise the rate limiter would treat
// every request as coming from the proxy itself.
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

// --- Global middleware stack ---------------------------------------------

// Security headers with a CSP tuned for this application: the default
// Helmet `img-src 'self' data:` policy blocks the Cloudinary URLs the
// API returns in `fileUrl`, which would break every image preview in
// the gallery. Only that one directive is extended (Cloudinary CDN);
// all other directives keep their secure defaults.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      "img-src": ["'self'", "data:", "https://res.cloudinary.com"],
    },
  },
}));

// CORS: reflects the configured origin list; `false` denies all origins
// when no allow-list has been configured.
app.use(cors({
  origin: allowedOrigins.length > 0 ? allowedOrigins : false,
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan("dev"));

// Rate limiting: applied to the whole `/api` surface. Uses the standard
// (draft-8) `RateLimit-*` headers and returns the project error envelope.
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) =>
      sendError(
        res,
        StatusCodes.TOO_MANY_REQUESTS,
        "Too many requests, please try again later.",
        "RATE_LIMITED"
      ),
  })
);

// --- Static hosting and API routers --------------------------------------

app.use(express.static(publicDirectory));
app.use("/api/health", healthRoutes);
app.use("/api/items", itemRoutes);
app.use("/api/integrations", integrationRoutes);

// --- Terminal middleware (order is significant) ---------------------------

app.use(notFound);   // must precede errorHandler
app.use(errorHandler); // must be the final `app.use`

export default app;