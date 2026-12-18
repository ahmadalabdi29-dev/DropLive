<div align="center">

# 📦 DropLive

**A full-stack file-sharing platform with realtime updates**

*Upload files, manage them from a responsive dashboard, and watch every change propagate live to all connected clients.*

[![Node.js](https://img.shields.io/badge/Node.js-24.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-8.x-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-4.x-262627?logo=socket.io&logoColor=white)](https://socket.io/)
[![Tests](https://img.shields.io/badge/tests-47%20passing-brightgreen)](#-testing)
[![License](https://img.shields.io/badge/license-MIT-blue)](#-license)

</div>

---

## 📑 Table of Contents

- [Overview](#-overview)
- [Key Features](#-key-features)
- [Tech Stack](#-tech-stack)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Entity Relationship Diagram](#-entity-relationship-diagram)
- [Getting Started](#-getting-started)
- [Environment Variables](#-environment-variables)
- [API Reference](#-api-reference)
- [Realtime Events (Socket.IO)](#-realtime-events-socketio)
- [Error Handling](#-error-handling)
- [Security](#-security)
- [Testing](#-testing)
- [Available Scripts](#-available-scripts)
- [Postman Collection](#-postman-collection)
- [License](#-license)

---

## 🔭 Overview

DropLive is a backend-driven file management application. Users can upload
images and documents, edit their metadata, replace or remove them, and receive
instant feedback — without ever refreshing the page.

The backend is built around a clean **layered architecture**:

| Layer | Responsibility |
| :--- | :--- |
| **Routes** | URL mapping, middleware chains, dependency wiring |
| **Controllers** | Request validation, orchestration, response shaping |
| **Services** | Business integrations (Cloudinary, quotes, e-mail, sockets) |
| **Models** | Mongoose schemas, indexes, persistence rules |
| **Middlewares** | Upload validation, rate limiting, error normalization |
| **Config** | Environment validation, database, SDK initialization |

Every asynchronous handler is wrapped with a central `asyncHandler`, and every
failure flows through a single terminal error handler that renders one
consistent JSON envelope for the client.

---

## ✨ Key Features

- **📤 File uploads** — images (JPEG, PNG, WebP) and documents (PDF, DOC, DOCX, MD, XLSX), up to **5 MB**
- **🕵️ Content-level validation** — magic-byte signature detection defeats renamed or spoofed files
- **☁️ Cloudinary storage** — assets stored in a dedicated folder with signed download URLs for documents
- **🔁 Full CRUD** — create, list (newest-first), read, update, and delete items
- **♻️ Safe file replacement** — the old remote asset is deleted only after the new one is safely persisted
- **🧹 Orphan cleanup** — compensating deletes guarantee no dangling Cloudinary assets after failures
- **⚡ Realtime** — `item_created` / `item_updated` / `item_deleted` broadcasts and an `online_users` presence counter
- **🌐 External integrations** — inspirational quote API on every upload + e-mail notification via Resend
- **🛡️ Hardened** — Helmet/CSP, CORS allow-list, rate limiting, strict environment validation
- **🧪 Tested** — 47 automated tests covering REST, sockets, uploads, integrations, and error handling

---

## 🛠️ Tech Stack

| Category | Technology |
| :--- | :--- |
| Runtime | Node.js 24 (ES Modules) |
| Framework | Express 5.1 |
| Database | MongoDB + Mongoose 8 |
| Realtime | Socket.IO 4 |
| File storage | Cloudinary |
| E-mail | Resend |
| HTTP client | Axios |
| Uploads | Multer (in-memory storage) |
| Security | Helmet, CORS, express-rate-limit |
| Logging | Morgan |
| Tests | Node.js built-in test runner (`node --test`) |

---

## 🏛️ Architecture

```
                         ┌──────────────────────────────┐
        Client ─────────▶│  Express app (src/app.js)    │
        (HTTP)           │  helmet → cors → parsers →   │
                         │  morgan → rate-limit →       │
                         │  static → routers →          │
                         │  notFound → errorHandler     │
                         └──────────┬───────────────────┘
                                    │
        ┌───────────────┬───────────┴────────┬─────────────────┐
        ▼               ▼                    ▼                 ▼
  /api/health     /api/items        /api/integrations    (Socket.IO)
  HealthRoutes     ItemRoutes       IntegrationRoutes    config/socket.js
        │               │                    │                 │
        ▼               ▼                    ▼                 ▼
  HealthController  ItemController    IntegrationController  SocketService
        │               │                    │                 │
        │        ┌──────┴───────┐            │                 │
        │        ▼              ▼            ▼                 │
        │  CloudinarySvc  IntegrationSvc  Quote API             │
        │        │              │                              │
        └────────┴──────┬───────┴──────────────────────────────┘
                        ▼
                 MongoDB (items) + Cloudinary + Resend
```

**Request lifecycle**

1. Global middlewares (security headers, CORS, body parsing, rate limiting).
2. Route middlewares (multipart parsing + content validation for uploads).
3. Controller validates input and orchestrates services.
4. Service performs the external operation (Cloudinary, quote API, e-mail).
5. Result is persisted, broadcast over Socket.IO, and returned via `sendSuccess`.
6. Any failure is thrown as an `ApiError` and rendered by `errorHandler` —
   never leaking internals (5xx details are suppressed).

---

## 🗂️ Project Structure

The whole application — backend and frontend — lives at the repository root:

```
DropLive/
├── server.js                  # Entry point: env validation, DB, HTTP + Socket.IO boot
├── package.json
├── .env.example               # Environment variable template (no secrets)
│
├── public/                    # 🎨 Frontend (served statically by Express)
│   ├── index.html             # Single-page UI
│   ├── css/
│   │   └── style.css          # Styling
│   └── js/
│       └── app.js             # Client logic + Socket.IO listeners
│
├── src/                       # ⚙️ Backend source
│   ├── app.js                 # Express app factory & middleware pipeline
│   ├── config/
│   │   ├── allowedOrigins.js  # CORS origin list parser
│   │   ├── cloudinary.js      # Cloudinary SDK configuration
│   │   ├── db.js              # Mongoose connection lifecycle
│   │   ├── socket.js          # Socket.IO server initialization
│   │   └── validateEnv.js     # Fail-fast environment validation
│   ├── routes/
│   │   ├── healthRoutes.js
│   │   ├── itemRoutes.js
│   │   └── integrationRoutes.js
│   ├── controllers/
│   │   ├── healthController.js
│   │   ├── itemController.js
│   │   └── integrationController.js
│   ├── services/
│   │   ├── cloudinaryService.js   # Upload / signed URLs / deletion
│   │   ├── integrationService.js  # Quote API + Resend notifications
│   │   └── socketService.js       # Realtime broadcasts & presence
│   ├── models/
│   │   └── Item.js            # Mongoose schema + indexes
│   ├── middlewares/
│   │   ├── upload.js          # Multer + magic-byte content validation
│   │   ├── asyncHandler.js    # Promise rejection → next(error)
│   │   ├── notFound.js        # 404 handler
│   │   └── errorHandler.js    # Terminal error normalizer
│   └── utils/
│       ├── ApiError.js        # Structured operational errors
│       └── apiResponse.js     # Success / error JSON envelopes
│
├── test/                      # 🧪 Automated test suite (47 tests)
├── postman/                   # 📬 Production Postman collection
└── doc/                       # 📚 Requirements & phase documentation
```

---

## 🗃️ Entity Relationship Diagram

DropLive persists a **single collection** — `items`. Each document represents
one uploaded file together with its metadata and the optional quote fetched at
creation time (embedded in `extraData`). The Cloudinary asset referenced by
`publicId` is a remote 1:1 counterpart kept in sync by the application.

```mermaid
erDiagram
    items {
        ObjectId  _id              PK "MongoDB document id"
        String    title            "1-120 chars, required"
        String    description      "0-1000 chars, optional"
        String    fileUrl          "Cloudinary HTTPS URL"
        String    publicId         "Cloudinary public id, unique"
        String    fileType         "MIME type, lowercase"
        String    fileResourceType "image | raw"
        String    fileName         "Original filename, max 255"
        Number    fileSize         "Bytes, 1 - 5242880"
        Mixed     extraData        "Embedded quote { quote, author }"
        Date      createdAt        "Set by timestamps"
        Date      updatedAt        "Set by timestamps"
    }

    items ||--|| cloudinary_asset : "references 1:1 via publicId"
    items ||--o{ notification : "email sent on create"

    cloudinary_asset {
        String publicId  PK "DropLive/folder asset id"
        String resourceType "image | raw"
        String secureUrl "Remote HTTPS URL"
    }

    notification {
        String subject  "New file uploaded"
        String recipient "Configured notification inbox"
    }
```

> **Notes**
> - `publicId` carries a **unique index** → guarantees a document never points
>   at an already-referenced remote asset.
> - `createdAt` is **descending-indexed** → powers the newest-first listing.
> - Deletion/removal keeps both sides consistent: the remote asset is removed
>   first, then the document (and vice-versa compensation on failure).

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** 24.x or newer
- **MongoDB** 7+ running locally or remotely
- A **Cloudinary** account (free tier is sufficient)
- A **Resend** API key (for e-mail notifications)

### Installation

```bash
# 1. Clone the repository
git clone <repository-url>
cd DropLive

# 2. Install dependencies
npm install

# 3. Create your environment file from the template
copy .env.example .env        # Windows
cp .env.example .env         # macOS / Linux

# 4. Fill in the variables described below, then start the server
npm start                     # production
npm run dev                   # development (auto-reload via nodemon)
```

> The backend and the frontend (`public/`) live in the **same directory** —
> `npm start` serves the API, the realtime layer, and the UI from one process.

The server starts on the configured port and logs:

```
MongoDB connected: <host>/<database>
HTTP and Socket.IO server running on port <port>
```

---

## 🔐 Environment Variables

All variables are **validated at boot** — the process refuses to start when
something is missing or malformed. Create `.env` from `.env.example` and fill
in your own values:

| Variable | Description |
| :--- | :--- |
| `PORT` | HTTP port the server listens on (1–65535) |
| `NODE_ENV` | `development`, `production`, or `test` |
| `MONGODB_URI` | MongoDB connection string (`mongodb://` or `mongodb+srv://`) |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `RESEND_API_KEY` | Resend API key (prefixed `re_`) |
| `RESEND_FROM_EMAIL` | Verified sender address for notifications |
| `NOTIFICATION_EMAIL` | Recipient inbox for upload notifications |
| `PUBLIC_API_URL` | Absolute http(s) URL of the quote provider |
| `SOCKET_CORS_ORIGIN` | Comma-separated list of allowed browser origins |
| `PUBLIC_API_TIMEOUT_MS` | *(Optional)* quote request timeout in ms — defaults to `5000` |

> ⚠️ Never commit `.env`. Only `.env.example` belongs in version control.

---

## 📡 API Reference

Base URL: `http://localhost:3000`

### Response Envelopes

**Success**

```json
{
  "success": true,
  "message": "Items retrieved successfully.",
  "data": { "items": [], "count": 0 }
}
```

**Error**

```json
{
  "success": false,
  "message": "Title is required.",
  "data": null,
  "code": "TITLE_REQUIRED",
  "details": null
}
```

> `details` is only populated for `4xx` responses and is always `null` for `5xx`
> to avoid leaking internal information.

---

### 🏥 Health

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Application status, environment, and database state |

```json
// 200 OK
{
  "success": true,
  "message": "Health check completed.",
  "data": {
    "status": "ok",
    "environment": "development",
    "database": { "connected": true, "status": "connected" }
  }
}
```

---

### 📦 Items

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/items` | List all items, newest first |
| `GET` | `/api/items/:id` | Get a single item by id |
| `POST` | `/api/items` | Create an item (multipart upload) |
| `PUT` | `/api/items/:id` | Update metadata and/or replace the file |
| `DELETE` | `/api/items/:id` | Delete the item and its remote asset |

#### `POST /api/items`

`Content-Type: multipart/form-data`

| Field | Type | Required | Constraints |
| :--- | :--- | :--- | :--- |
| `title` | text | ✅ | 1–120 characters |
| `description` | text | ❌ | max 1000 characters |
| `file` | file | ✅ | ≤ 5 MB, allowed formats only |

**Allowed formats:** JPEG · JPG · PNG · WebP · PDF · DOC · DOCX · MD · XLSX

```bash
curl -X POST http://localhost:3000/api/items \
  -F "title=Quarterly Report" \
  -F "description=Q4 summary" \
  -F "file=@report.pdf"
```

```json
// 201 Created
{
  "success": true,
  "message": "Item created successfully.",
  "data": {
    "_id": "…",
    "title": "Quarterly Report",
    "description": "Q4 summary",
    "fileUrl": "https://res.cloudinary.com/…/raw/upload/…",
    "publicId": "DropLive/report_x1y2z3",
    "fileType": "application/pdf",
    "fileResourceType": "raw",
    "fileName": "report.pdf",
    "fileSize": 184320,
    "extraData": { "quote": "…", "author": "…" }
  }
}
```

> Raw (document) assets return a **signed attachment URL** that forces a
> download with the original filename. Image assets return the plain HTTPS URL.

#### `PUT /api/items/:id`

Accepts the same fields as `POST`, but **all are optional** — only the provided
values are changed. When a new `file` is sent, the previous asset is removed
*after* the update succeeds.

#### `DELETE /api/items/:id`

```json
// 200 OK
{
  "success": true,
  "message": "Item deleted successfully.",
  "data": { "id": "…", "publicId": "DropLive/report_x1y2z3" }
}
```

---

### 🌐 Integrations

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/integrations/quote` | Random inspirational quote from the provider |

```json
// 200 OK
{
  "success": true,
  "message": "Quote retrieved successfully.",
  "data": { "quote": "Keep moving forward.", "author": "A. User" }
}
```

Provider failures return `502 Bad Gateway` (`QUOTE_API_UNAVAILABLE`,
`QUOTE_API_INVALID_RESPONSE`) or `504 Gateway Timeout` (`QUOTE_API_TIMEOUT`).

---

### 📊 Status Codes

| Code | Meaning | Example codes |
| :--- | :--- | :--- |
| `200` | OK | `GET`, `PUT`, `DELETE` success |
| `201` | Created | `POST /api/items` |
| `400` | Bad request | `TITLE_REQUIRED`, `INVALID_JSON`, `INVALID_ITEM_ID` |
| `404` | Not found | `ROUTE_NOT_FOUND`, `ITEM_NOT_FOUND` |
| `413` | Payload too large | `FILE_TOO_LARGE` |
| `415` | Unsupported media type | `UNSUPPORTED_FILE_TYPE` |
| `429` | Rate limited | `RATE_LIMITED` |
| `502` | Bad gateway | `QUOTE_API_UNAVAILABLE`, `CLOUDINARY_SERVICE_UNAVAILABLE` |
| `504` | Gateway timeout | `QUOTE_API_TIMEOUT` |
| `500` | Internal error | `INTERNAL_SERVER_ERROR` (details suppressed) |

---

## 📡 Realtime Events (Socket.IO)

Clients connect to the same host/port as the HTTP server.

| Event | Direction | Payload | When |
| :--- | :--- | :--- | :--- |
| `online_users` | 📤 server → all | `{ count: number }` | On every connect/disconnect |
| `item_created` | 📤 server → all | full item object | After a successful upload |
| `item_updated` | 📤 server → all | full item object | After a successful update |
| `item_deleted` | 📤 server → all | `{ id: string }` | After a successful delete |

```js
import { io } from "socket.io-client";

const socket = io("http://localhost:3000");

socket.on("online_users", ({ count }) => console.log("online:", count));
socket.on("item_created", (item) => console.log("new upload:", item.title));
socket.on("item_updated", (item) => console.log("updated:", item.title));
socket.on("item_deleted", ({ id }) => console.log("removed:", id));
```

> Failed operations **never** broadcast — clients only observe committed changes.

---

## ⚠️ Error Handling

All errors pass through a single terminal middleware that maps known failure
types to stable, machine-readable codes:

| Source | Handling |
| :--- | :--- |
| `ApiError` | Uses its own `statusCode`, `message`, `code`, `details` |
| Mongoose validation / cast | `400 VALIDATION_ERROR` / `400 INVALID_MONGO_IDENTIFIER` |
| Multer limits & field errors | `413 FILE_TOO_LARGE`, `400 TOO_MANY_FILES`, `400 UNEXPECTED_UPLOAD_FIELD` |
| Cloudinary failure | `502 CLOUDINARY_SERVICE_UNAVAILABLE` (generic message) |
| Malformed JSON body | `400 INVALID_JSON` |
| Unknown errors | `500 INTERNAL_SERVER_ERROR` — internals never exposed |

---

## 🛡️ Security

- **Helmet** — hardened HTTP headers and a strict Content-Security-Policy
- **CORS allow-list** — shared origins for HTTP and Socket.IO (`SOCKET_CORS_ORIGIN`)
- **Rate limiting** — 100 requests / 15 minutes per IP on `/api` (standard `RateLimit` headers)
- **Fail-fast environment validation** — invalid configuration stops the process at boot
- **Magic-byte file validation** — content must match a supported format, defeating renamed uploads
- **Size caps** — 5 MB enforced both in Multer and the Mongoose schema
- **5xx sanitization** — error details are suppressed in production responses
- **Graceful shutdown** — `SIGINT`/`SIGTERM` close Socket.IO, HTTP, then the database

---

## 🧪 Testing

```bash
npm test
```

The suite runs on Node's built-in test runner and covers:

| Area | File | Focus |
| :--- | :--- | :--- |
| Server & environment | `server.test.js`, `environment.test.js` | Boot, env validation |
| File validation | `upload.test.js` | Signatures, MIME normalization, size limits |
| CRUD | `crud.test.js`, `itemController.test.js` | Full item lifecycle |
| Realtime | `socket.test.js` | Presence, broadcasts, no-broadcast on failure |
| Integrations | `integrations.test.js` | Quote API + provider failures |
| Errors | `errorHandler.test.js` | Envelope, codes, 5xx sanitization |
| Storage | `cloudinaryService.test.js` | Upload/URL/delete behaviour |

**Current status: 47/47 passing** ✅

---

## ▶️ Available Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| Start | `npm start` | Run the production server |
| Develop | `npm run dev` | Run with auto-reload (nodemon) |
| Test | `npm test` | Run the full automated test suite |

---

## 📬 Postman Collection

A production-ready collection lives at:

```
postman/DropLive Backend API.postman_collection.json
```

It mirrors the deployed API exactly (real endpoints, real envelopes, no
test-only fixtures). Import it into Postman and set the `baseUrl` variable to
your server URL.

---

## 📄 License

This project is licensed under the **MIT License** — see the repository for
details.

---

<div align="center">

**DropLive** — *share files, live.*

</div>
