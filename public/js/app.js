/**
 * DropLive — Frontend Application Controller
 * ===========================================
 *
 * Drives the DropLive real-time file-sharing UI: REST integration,
 * Socket.IO synchronization, upload/edit/delete flows, the realtime
 * gallery, dialogs, and the centralized toast system.
 *
 * Architecture notes:
 *   - Vanilla JS, no framework or build step; DOM is built
 *     programmatically for gallery cards (never injecting raw API HTML).
 *   - Item state lives in `state.items` (Map keyed by `_id`) and is
 *     reconciled against `GET /api/items` using a revision log
 *     (`state.itemEvents`) so socket events racing a list fetch are
 *     never lost or duplicated.
 *   - Visual concerns are delegated to CSS state classes (is-*,
 *     has-*); this module only toggles them, keeping behavior and
 *     presentation reasonably separated.
 *   - All API errors flow through `request()`, which normalizes the
 *     standardized `{ success, message, code, details }` envelope.
 *
 * @module public/js/app
 */

/* ============================================================
 * Constants
 * ============================================================ */

/** Maximum upload size mirrored from the backend limit (5 MB). */
const MAX_FILE_SIZE = 5 * 1024 * 1024;

/** File extensions accepted by the backend upload middleware. */
const ACCEPTED_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "webp", "pdf", "doc", "docx", "md", "xlsx",
]);

/** Fallback message for errors without a server-provided message. */
const GENERIC_ERROR = "Something went wrong. Please try again.";

/** Maximum number of toasts visible simultaneously. */
const MAX_VISIBLE_TOASTS = 4;

/** Toast lifetime in milliseconds before the exit animation runs. */
const TOAST_DURATION = 4200;

/** Static, dependency-free SVG glyphs used by toast notifications. */
const TOAST_ICONS = {
  success:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/></svg>',
  error:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16.2h.01"/></svg>',
  warning:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4.5 21 19H3z"/><path d="M12 10v4"/><path d="M12 16.8h.01"/></svg>',
  info:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>',
};

/* ============================================================
 * DOM References
 * ============================================================ */

const elements = {
  uploadForm: document.querySelector("#upload-form"),
  uploadTitle: document.querySelector("#upload-title"),
  uploadDescription: document.querySelector("#upload-description"),
  uploadFile: document.querySelector("#upload-file"),
  uploadDropzone: document.querySelector("#upload-dropzone"),
  uploadSelected: document.querySelector("#upload-selected-file"),
  uploadFeedback: document.querySelector("#upload-feedback"),
  itemGrid: document.querySelector("#item-grid"),
  itemCount: document.querySelector("#item-count"),
  feedMessage: document.querySelector("#feed-message"),
  liveStatus: document.querySelector("#live-status"),
  connectionCount: document.querySelector("#connection-count"),
  quoteCard: document.querySelector(".quote-card"),
  quoteText: document.querySelector("#quote-text"),
  quoteAuthor: document.querySelector("#quote-author"),
  quoteRefresh: document.querySelector("#quote-refresh"),
  editDialog: document.querySelector("#edit-dialog"),
  editForm: document.querySelector("#edit-form"),
  editTitle: document.querySelector("#edit-title"),
  editDescription: document.querySelector("#edit-description"),
  editFile: document.querySelector("#edit-file"),
  editFeedback: document.querySelector("#edit-feedback"),
  deleteDialog: document.querySelector("#delete-dialog"),
  deleteForm: document.querySelector("#delete-form"),
  deleteItemName: document.querySelector("#delete-item-name"),
  deleteFeedback: document.querySelector("#delete-feedback"),
  detailDialog: document.querySelector("#detail-dialog"),
  detailHeading: document.querySelector("#detail-heading"),
  detailPreview: document.querySelector("#detail-preview"),
  detailDescription: document.querySelector("#detail-description"),
  detailFilename: document.querySelector("#detail-filename"),
  detailSize: document.querySelector("#detail-size"),
  detailCreated: document.querySelector("#detail-created"),
  detailUpdated: document.querySelector("#detail-updated"),
  detailQuote: document.querySelector("#detail-quote"),
  detailQuoteText: document.querySelector("#detail-quote-text"),
  detailQuoteAuthor: document.querySelector("#detail-quote-author"),
  detailOpen: document.querySelector("#detail-open"),
  toastRegion: document.querySelector("#toast-region"),
};

/* ============================================================
 * Application State
 * ============================================================ */

const state = {
  items: new Map(),
  itemEvents: new Map(),
  mutationRevision: 0,
  listRequestVersion: 0,
  latestAppliedRequest: 0,
  editingId: null,
  deletingId: null,
  hasLoadedItems: false,
  hasConnected: false,
  renderedOnce: false,
  connectionTimer: null,
};

/* ============================================================
 * Small DOM / Formatting Helpers
 * ============================================================ */

/**
 * Creates a DOM element with an optional class list and text content.
 *
 * @param {string} tag - HTML tag name.
 * @param {string} [className] - Space-separated class list.
 * @param {string} [text] - Text content (assigned via textContent).
 * @returns {HTMLElement} The created element.
 */
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Extracts the lowercase extension of a file name.
 *
 * @param {string} [fileName] - File name to inspect.
 * @returns {string} Extension without the dot, or an empty string.
 */
function getFileExtension(fileName = "") {
  const lastDot = fileName.lastIndexOf(".");
  return lastDot < 0 ? "" : fileName.slice(lastDot + 1).toLowerCase();
}

/**
 * Validates a selected file against extension and size rules.
 *
 * @param {File} [file] - File to validate.
 * @returns {string} Empty string when valid, otherwise the error message.
 */
function validateFile(file) {
  if (!file) return "Choose a file to share.";
  if (!ACCEPTED_EXTENSIONS.has(getFileExtension(file.name))) {
    return "That file type isn't supported. Choose an image or supported document.";
  }
  if (file.size > MAX_FILE_SIZE) return "This file is larger than the 5 MB limit.";
  return "";
}

/**
 * Formats a byte count into a human-readable size string.
 *
 * @param {number} size - Size in bytes.
 * @returns {string} Formatted size (e.g. "1.2 MB").
 */
function formatFileSize(size) {
  if (!Number.isFinite(Number(size)) || Number(size) < 0) return "Size unavailable";
  const bytes = Number(size);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Formats a timestamp as a short localized date.
 *
 * @param {string|number|Date} [value] - Timestamp to format.
 * @returns {string} Localized date, or an empty string when invalid.
 */
function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
}

/**
 * Resolves an API-provided URL to a safe http(s) absolute URL.
 * Guards against `javascript:` or malformed values before they reach
 * anchors or image sources.
 *
 * @param {string} value - URL supplied by the backend.
 * @returns {string} Absolute http(s) URL, or an empty string when unsafe.
 */
function getSafeFileUrl(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

/* ============================================================
 * API Transport
 * ============================================================ */

/**
 * Performs a fetch request and normalizes the DropLive response
 * envelope. Failures are thrown as `Error` instances carrying
 * `status`, `code`, and (for 4xx) `details` so field-level errors
 * can be rendered next to the offending input.
 *
 * @param {string} path - Request path (same-origin).
 * @param {RequestInit} [options] - Fetch options.
 * @returns {Promise<any>} The `data` payload of a success envelope.
 * @throws {Error} Network failure, invalid JSON, or API error.
 */
async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unexpected response. Please try again.");
  }

  if (!response.ok || payload?.success === false) {
    const error = new Error(
      typeof payload?.message === "string" && payload.message
        ? payload.message
        : GENERIC_ERROR,
    );
    error.status = response.status;
    error.code = payload?.code || null;
    error.details = response.status < 500 && Array.isArray(payload?.details)
      ? payload.details
      : [];
    throw error;
  }

  return payload?.data;
}

/* ============================================================
 * Form Feedback & Field Errors
 * ============================================================ */

/**
 * Renders (or clears) a form-level feedback message.
 *
 * @param {HTMLElement} element - Feedback element.
 * @param {string} message - Message text (empty to clear).
 * @param {boolean} [isError=false] - Whether to use the error style.
 */
function showFeedback(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

/**
 * Clears every field-level error inside a form.
 *
 * @param {HTMLFormElement} form - Target form.
 */
function clearFieldErrors(form) {
  form.querySelectorAll(".field-error").forEach((error) => {
    error.textContent = "";
  });
}

/**
 * Writes a field-level error message next to a known input.
 *
 * @param {HTMLFormElement} form - Owning form (`upload-form` / `edit-form`).
 * @param {string} field - One of `title`, `description`, `file`.
 * @param {string} message - Message to display.
 * @returns {boolean} True when the error was placed.
 */
function setFieldError(form, field, message) {
  const fieldId = ["title", "description", "file"].includes(field) ? field : null;
  if (!fieldId) return false;
  const error = form.querySelector(`#${form.id === "edit-form" ? "edit" : "upload"}-${fieldId}-error`);
  if (!error) return false;
  error.textContent = message;
  return true;
}

/**
 * Maps API error codes and validation details onto form fields.
 *
 * @param {HTMLFormElement} form - Target form.
 * @param {Error} error - Normalized API error.
 * @returns {boolean} True when at least one field error was rendered
 *                    (the caller then suppresses the generic banner).
 */
function showApiErrors(form, error) {
  let hasFieldError = false;
  const codeFields = {
    TITLE_REQUIRED: "title",
    TITLE_TOO_LONG: "title",
    DESCRIPTION_TOO_LONG: "description",
    FILE_REQUIRED: "file",
    FILE_TOO_LARGE: "file",
    UNSUPPORTED_FILE_TYPE: "file",
    INVALID_FILE_SIGNATURE: "file",
  };
  const codeField = codeFields[error.code];
  if (codeField) {
    hasFieldError = setFieldError(form, codeField, error.message) || hasFieldError;
  }
  error.details.forEach((detail) => {
    if (detail && typeof detail.field === "string" && typeof detail.message === "string") {
      hasFieldError = setFieldError(form, detail.field, detail.message) || hasFieldError;
    }
  });
  return hasFieldError;
}

/* ============================================================
 * Toast Notifications
 * ============================================================ */

/**
 * Shows a typed toast notification in the centralized region.
 * Supported types: `success`, `error`, `warning`, `info`
 * (legacy boolean arguments are still accepted).
 * The region is capped so notifications never pile up indefinitely,
 * and each toast announces itself politely to assistive tech.
 *
 * @param {string} message - Message text.
 * @param {"success"|"error"|"warning"|"info"|boolean} [type="success"] - Variant.
 */
function showToast(message, type = "success") {
  const variant = typeof type === "boolean" ? (type ? "error" : "success") : type;
  const resolved = TOAST_ICONS[variant] ? variant : "success";

  const toast = createElement("div", `toast toast-${resolved}`);
  toast.setAttribute("role", resolved === "error" ? "alert" : "status");

  const icon = createElement("span", "toast-icon");
  icon.innerHTML = TOAST_ICONS[resolved];
  toast.append(icon, createElement("span", "", message));

  // Cap visible toasts: drop the oldest first.
  while (elements.toastRegion.childElementCount >= MAX_VISIBLE_TOASTS) {
    elements.toastRegion.firstElementChild.remove();
  }
  elements.toastRegion.append(toast);

  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    toast.addEventListener("animationend", () => toast.remove(), { once: true });
    // Fallback in case the exit animation never fires.
    window.setTimeout(() => toast.remove(), 500);
  }, TOAST_DURATION);
}

/* ============================================================
 * Gallery Rendering
 * ============================================================ */

/**
 * Returns all known items sorted newest-first (createdAt desc).
 *
 * @returns {Array<Object>} Sorted item list.
 */
function orderedItems() {
  return [...state.items.values()].sort((first, second) => {
    const firstDate = new Date(first.createdAt || 0).getTime() || 0;
    const secondDate = new Date(second.createdAt || 0).getTime() || 0;
    return secondDate - firstDate;
  });
}

/**
 * Returns the uppercase extension label for an item.
 *
 * @param {Object} item - Item record.
 * @returns {string} Uppercase extension or "FILE".
 */
function fileTypeLabel(item) {
  const extension = getFileExtension(item.fileName);
  return extension ? extension.toUpperCase() : "FILE";
}

/**
 * Derives the visual presentation of a file (icon family + label)
 * from its extension and MIME type.
 *
 * @param {Object} item - Item (or file-like object with name/type).
 * @returns {{type: string, label: string}} Presentation descriptor.
 */
function getFilePresentation(item) {
  const extension = getFileExtension(item.fileName);
  const mime = typeof item.fileType === "string" ? item.fileType.toLowerCase() : "";

  if (extension === "pdf") return { type: "pdf", label: "PDF" };
  if (["doc", "docx"].includes(extension)) return { type: "word", label: extension === "docx" ? "DOCX" : "DOC" };
  if (extension === "xlsx") return { type: "sheet", label: "XLSX" };
  if (extension === "md") return { type: "markdown", label: "MD" };
  if (["jpg", "jpeg", "png", "webp"].includes(extension) || mime.startsWith("image/")) {
    return { type: "image", label: extension ? extension.toUpperCase() : "IMAGE" };
  }
  return { type: "file", label: extension ? extension.toUpperCase() : "FILE" };
}

/**
 * Builds the stylized document SVG icon used by non-image previews.
 *
 * @returns {SVGSVGElement} The icon markup.
 */
function createFileIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 54 64");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "file-svg");

  const body = document.createElementNS("http://www.w3.org/2000/svg", "path");
  body.setAttribute("d", "M10 3h24l10 10v46H10z");
  body.setAttribute("class", "file-body");

  const fold = document.createElementNS("http://www.w3.org/2000/svg", "path");
  fold.setAttribute("d", "M34 3v11h10");
  fold.setAttribute("class", "file-fold");

  const topLine = document.createElementNS("http://www.w3.org/2000/svg", "path");
  topLine.setAttribute("d", "M17 38h20");
  topLine.setAttribute("class", "file-line");
  topLine.setAttribute("stroke-width", "2");
  topLine.setAttribute("stroke-linecap", "round");

  const middleLine = document.createElementNS("http://www.w3.org/2000/svg", "path");
  middleLine.setAttribute("d", "M17 44h20");
  middleLine.setAttribute("class", "file-line");
  middleLine.setAttribute("stroke-width", "2");
  middleLine.setAttribute("stroke-linecap", "round");

  svg.append(body, fold, topLine, middleLine);
  return svg;
}

/**
 * Builds the preview block for an item: an image (with a graceful
 * document fallback on load failure) or a typed document icon.
 *
 * @param {Object} item - Item record.
 * @returns {HTMLElement} `.item-preview` element.
 */
function createPreview(item) {
  const preview = createElement("div", "item-preview");
  const isImage = item.fileResourceType === "image"
    || (typeof item.fileType === "string" && item.fileType.startsWith("image/"));
  const fileUrl = getSafeFileUrl(item.fileUrl);

  if (isImage && fileUrl) {
    const image = document.createElement("img");
    image.src = fileUrl;
    image.alt = `Preview of ${item.title || item.fileName || "shared image"}`;
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.replaceWith(createDocumentPreview(item));
    }, { once: true });
    preview.append(image);
  } else {
    preview.append(createDocumentPreview(item));
  }

  return preview;
}

/**
 * Builds a typed document placeholder (icon + type label).
 *
 * @param {Object} item - Item record.
 * @returns {HTMLElement} `.document-preview` element.
 */
function createDocumentPreview(item) {
  const preview = createElement("div", "document-preview");
  const presentation = getFilePresentation(item);
  preview.classList.add(`type-${presentation.type}`);
  preview.setAttribute("aria-label", `${presentation.label} document`);
  preview.append(createFileIcon());
  preview.append(createElement("span", "file-label", presentation.label));
  return preview;
}

/**
 * Builds a gallery card: preview (clickable → details dialog),
 * an overflow action menu (details / edit / remove), title,
 * description, metadata, and the open/download action.
 *
 * @param {Object} item - Item record.
 * @returns {HTMLElement} `.item-card` element.
 */
function createCard(item) {
  const card = createElement("article", "item-card");
  card.dataset.itemId = item._id;
  card.dataset.fileType = getFilePresentation(item).type;

  const preview = createPreview(item);

  // Image cards carry a compact type badge (document previews already
  // render their own type label inside the icon).
  if (card.dataset.fileType === "image") {
    preview.append(createElement("span", "preview-badge", getFilePresentation(item).label));
  }

  // Pointer affordance: clicking the preview opens the details dialog.
  // Keyboard users reach the same action through the overflow menu.
  preview.addEventListener("click", (event) => {
    if (event.target.closest(".card-actions")) return;
    openDetailDialog(item);
  });

  const content = createElement("div", "item-card-content");
  const title = createElement("h3", "item-card-title", item.title || "Untitled file");
  const description = createElement("p", "item-description", item.description || "");
  const meta = createElement("div", "item-meta");
  meta.append(createElement("span", "item-filename", item.fileName || "Shared file"));
  const metaRight = createElement("span", "item-size", formatFileSize(item.fileSize));
  const date = formatDate(item.updatedAt || item.createdAt);
  if (date) metaRight.textContent += ` · ${date}`;
  meta.append(metaRight);

  // Open / download action (safe URL only; disabled when unavailable).
  const fileUrl = getSafeFileUrl(item.fileUrl);
  let openLink;
  if (fileUrl) {
    openLink = document.createElement("a");
    openLink.className = "item-open";
    openLink.href = fileUrl;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.setAttribute("aria-label", `Open or download ${item.fileName || item.title || "shared file"}`);
  } else {
    openLink = document.createElement("button");
    openLink.className = "item-open";
    openLink.type = "button";
    openLink.disabled = true;
    openLink.setAttribute("aria-label", "File link unavailable");
  }
  openLink.append(createElement("span", "", fileUrl ? "Open / Download" : "File link unavailable"));
  openLink.append(createElement("span", "", "↗"));

  const footer = createElement("div", "item-card-footer");
  footer.append(openLink);

  // Overflow menu built on <details> so it works without extra JS state.
  const menu = document.createElement("details");
  menu.className = "card-actions";
  const menuButton = createElement("summary", "card-menu", "⋯");
  menuButton.setAttribute("aria-label", `Actions for ${item.title || item.fileName || "shared file"}`);
  const menuContent = createElement("div", "card-action-menu");

  const detailsButton = createElement("button", "", "View details");
  detailsButton.type = "button";
  detailsButton.addEventListener("click", () => {
    menu.open = false;
    openDetailDialog(item);
  });

  const editButton = createElement("button", "", "Edit details");
  editButton.type = "button";
  editButton.addEventListener("click", () => {
    menu.open = false;
    openEditDialog(item);
  });

  const deleteButton = createElement("button", "is-danger", "Remove file");
  deleteButton.type = "button";
  deleteButton.addEventListener("click", () => {
    menu.open = false;
    openDeleteDialog(item);
  });

  menuContent.append(detailsButton, editButton, deleteButton);
  menu.append(menuButton, menuContent);
  preview.append(menu);

  content.append(title, description, meta, footer);
  card.append(preview, content);
  return card;
}

/**
 * Re-renders the gallery from current state.
 *
 * The very first render staggers card entrances for a polished page
 * load; subsequent renders (socket events, reconciliation) only
 * animate the specific highlighted card so the grid never jumps.
 *
 * @param {{highlightId?: string}} [options] - Render options.
 */
function renderFeed({ highlightId } = {}) {
  const items = orderedItems();
  const isInitialRender = !state.renderedOnce;
  state.renderedOnce = true;

  elements.itemCount.textContent = String(items.length);
  elements.itemGrid.replaceChildren();
  elements.itemGrid.setAttribute("aria-busy", "false");

  if (!items.length) {
    const empty = createElement("div", "empty-state");
    empty.append(createElement("div", "empty-illustration", "↗"));
    empty.append(createElement("h3", "", "It's a little quiet here"));
    empty.append(createElement("p", "", "Be the first to share something good with everyone on the board."));
    const action = createElement("a", "button button-primary", "Share the first file");
    action.href = "#upload-panel";
    empty.append(action);
    elements.itemGrid.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  items.forEach((item, index) => {
    if (!item || typeof item._id !== "string") return;
    const card = createCard(item);
    if (isInitialRender) {
      card.classList.add("is-entering");
      card.style.animationDelay = `${Math.min(index, 11) * 55}ms`;
    }
    if (item._id === highlightId) card.classList.add("is-highlighted");
    fragment.append(card);
  });
  elements.itemGrid.append(fragment);
}

/**
 * Renders a retryable error banner above the gallery.
 *
 * @param {string} message - Error message to display.
 */
function showFeedError(message) {
  const retryButton = createElement("button", "feed-retry", "Retry");
  retryButton.type = "button";
  retryButton.addEventListener("click", () => loadItems());
  elements.feedMessage.replaceChildren(
    createElement("span", "", message),
    retryButton,
  );
  elements.feedMessage.hidden = false;
}

/* ============================================================
 * State Mutations (shared by REST + socket paths)
 * ============================================================ */

/**
 * Inserts or replaces an item and re-renders. New items arriving via
 * socket are highlighted and announced with a toast.
 *
 * @param {Object} item - Item payload.
 * @param {boolean} [announce=false] - Whether to announce a new arrival.
 */
function upsertItem(item, announce = false) {
  if (!item || typeof item._id !== "string") return;
  const existed = state.items.has(item._id);
  state.items.set(item._id, item);
  state.mutationRevision += 1;
  state.itemEvents.set(item._id, {
    revision: state.mutationRevision,
    item,
  });
  renderFeed({ highlightId: announce && !existed ? item._id : undefined });
  if (announce && !existed) showToast("A new file just landed on the board.");
}

/**
 * Removes an item, records the mutation, and closes the delete
 * dialog when it targeted this item.
 *
 * @param {string} id - Item id.
 */
function removeItem(id) {
  if (typeof id !== "string") return;
  state.items.delete(id);
  state.mutationRevision += 1;
  state.itemEvents.set(id, { revision: state.mutationRevision, item: null });
  renderFeed();
  if (state.deletingId === id && elements.deleteDialog.open) elements.deleteDialog.close();
}

/* ============================================================
 * Data Loading
 * ============================================================ */

/**
 * Loads the item list and reconciles it with any socket mutations
 * that raced the request. Out-of-order responses are discarded via
 * a monotonic request version.
 *
 * @param {{showError?: boolean}} [options] - Load options.
 */
async function loadItems({ showError = true } = {}) {
  const requestVersion = ++state.listRequestVersion;
  const requestRevision = state.mutationRevision;
  if (!state.hasLoadedItems) {
    elements.itemGrid.setAttribute("aria-busy", "true");
  }
  try {
    const data = await request("/api/items");
    const items = Array.isArray(data?.items) ? data.items : [];
    if (requestVersion < state.latestAppliedRequest) return;
    const reconciledItems = new Map(
      items.filter((item) => item && typeof item._id === "string").map((item) => [item._id, item]),
    );
    state.itemEvents.forEach((event, id) => {
      if (event.revision > requestRevision) {
        if (event.item) reconciledItems.set(id, event.item);
        else reconciledItems.delete(id);
      }
    });
    state.items = reconciledItems;
    state.latestAppliedRequest = requestVersion;
    for (const [id, event] of state.itemEvents) {
      if (event.revision <= requestRevision) state.itemEvents.delete(id);
    }
    state.hasLoadedItems = true;
    elements.feedMessage.hidden = true;
    renderFeed();
  } catch (error) {
    if (!state.hasLoadedItems) {
      if (state.items.size) {
        renderFeed();
        showFeedError(`${error.message || GENERIC_ERROR} Live items are still shown.`);
      } else {
        elements.itemCount.textContent = "—";
        elements.itemGrid.replaceChildren();
        elements.itemGrid.setAttribute("aria-busy", "false");
        const errorState = createElement("div", "error-state");
        errorState.append(createElement("div", "empty-illustration", "↻"));
        errorState.append(createElement("h3", "", "The board couldn't load"));
        errorState.append(createElement("p", "", error.message || GENERIC_ERROR));
        const retryButton = createElement("button", "button button-quiet", "Try again");
        retryButton.type = "button";
        retryButton.addEventListener("click", () => loadItems());
        errorState.append(retryButton);
        elements.itemGrid.append(errorState);
      }
    } else if (showError) {
      showFeedError(`${error.message || GENERIC_ERROR} Your current board is still here.`);
    }
  }
}

/**
 * Loads the inspirational quote into the quote card, toggling the
 * CSS loading skeleton for the duration of the request.
 */
async function loadQuote() {
  elements.quoteCard.classList.add("is-loading");
  elements.quoteText.textContent = "Finding a little inspiration...";
  elements.quoteAuthor.textContent = "";
  elements.quoteRefresh.disabled = true;
  try {
    const quote = await request("/api/integrations/quote");
    if (typeof quote?.quote !== "string" || !quote.quote.trim()) {
      throw new Error("Quote is unavailable right now.");
    }
    elements.quoteText.textContent = quote.quote;
    elements.quoteAuthor.textContent = typeof quote.author === "string" && quote.author.trim()
      ? `— ${quote.author}`
      : "";
  } catch {
    elements.quoteText.textContent = "A little inspiration is taking a moment.";
    elements.quoteAuthor.textContent = "Try again when you're ready.";
  } finally {
    elements.quoteCard.classList.remove("is-loading");
    elements.quoteRefresh.disabled = false;
  }
}

/* ============================================================
 * Upload Dropzone States
 * ============================================================ */

/**
 * Syncs the dropzone visual state with the current file selection:
 * empty, valid (`is-filled`), or rejected (`is-invalid`).
 *
 * @param {File} [file] - Currently selected file, if any.
 */
function updateSelectedFile(file) {
  const prompt = elements.uploadDropzone.querySelector(".dropzone-prompt");
  const error = document.querySelector("#upload-file-error");
  const chip = elements.uploadSelected.querySelector(".file-chip-icon");
  error.textContent = "";
  elements.uploadDropzone.classList.remove("is-invalid");

  if (!file) {
    elements.uploadSelected.hidden = true;
    elements.uploadDropzone.classList.remove("is-filled");
    prompt.hidden = false;
    chip.textContent = "FILE";
    chip.className = "file-chip-icon";
    return;
  }
  const presentation = getFilePresentation({ fileName: file.name, fileType: file.type });
  chip.textContent = presentation.label;
  chip.className = `file-chip-icon type-${presentation.type}`;
  const validationError = validateFile(file);
  if (validationError) {
    error.textContent = validationError;
    elements.uploadFile.value = "";
    elements.uploadSelected.hidden = true;
    elements.uploadDropzone.classList.add("is-invalid");
    elements.uploadDropzone.classList.remove("is-filled");
    prompt.hidden = false;
    return;
  }
  elements.uploadSelected.querySelector(".selected-file-name").textContent = file.name;
  elements.uploadSelected.querySelector(".selected-file-size").textContent = formatFileSize(file.size);
  elements.uploadSelected.hidden = false;
  elements.uploadDropzone.classList.add("is-filled");
  prompt.hidden = true;
}

/* ============================================================
 * Validation & Pending States
 * ============================================================ */

/**
 * Validates title/description lengths before submission.
 *
 * @param {HTMLFormElement} form - Target form.
 * @param {string} title - Raw title value.
 * @param {string} description - Raw description value.
 * @returns {HTMLElement|null} First invalid input to focus, if any.
 */
function validateMetadata(form, title, description) {
  let firstInvalid = null;
  if (!title.trim()) {
    setFieldError(form, "title", "Add a title for your file.");
    firstInvalid = form.querySelector('[name="title"]');
  } else if (title.trim().length > 120) {
    setFieldError(form, "title", "Titles can be up to 120 characters.");
    firstInvalid = form.querySelector('[name="title"]');
  }
  if (description.length > 1000) {
    setFieldError(form, "description", "Descriptions can be up to 1,000 characters.");
    firstInvalid ||= form.querySelector('[name="description"]');
  }
  return firstInvalid;
}

/**
 * Toggles a button's pending state, swapping its content for a
 * spinner + label while disabled and restoring the original markup
 * afterwards.
 *
 * @param {HTMLButtonElement} button - Target button.
 * @param {boolean} pending - Whether to enter the pending state.
 * @param {string} [label] - Pending label text.
 */
function setPending(button, pending, label) {
  if (pending) {
    button.dataset.originalMarkup = button.innerHTML;
    button.disabled = true;
    const spinner = createElement("span", "button-spinner");
    spinner.setAttribute("aria-hidden", "true");
    button.replaceChildren(spinner, createElement("span", "", label));
  } else {
    button.disabled = false;
    if (button.dataset.originalMarkup) {
      button.innerHTML = button.dataset.originalMarkup;
      delete button.dataset.originalMarkup;
    }
  }
}

/* ============================================================
 * Upload Flow
 * ============================================================ */

elements.uploadForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearFieldErrors(elements.uploadForm);
  showFeedback(elements.uploadFeedback, "");
  const title = elements.uploadTitle.value;
  const description = elements.uploadDescription.value;
  const file = elements.uploadFile.files[0];
  const firstInvalid = validateMetadata(elements.uploadForm, title, description);
  const fileError = validateFile(file);
  if (fileError) setFieldError(elements.uploadForm, "file", fileError);
  if (firstInvalid || fileError) {
    if (firstInvalid) firstInvalid.focus();
    else elements.uploadFile.focus();
    return;
  }

  const button = elements.uploadForm.querySelector('[type="submit"]');
  const dropzone = elements.uploadDropzone;
  setPending(button, true, "Sharing your file...");
  dropzone.classList.add("is-uploading");
  try {
    const body = new FormData();
    body.append("title", title.trim());
    body.append("description", description.trim());
    body.append("file", file);
    const item = await request("/api/items", { method: "POST", body });
    upsertItem(item);
    elements.uploadForm.reset();
    updateSelectedFile(null);
    showFeedback(elements.uploadFeedback, "Your file is on the board. Thanks for sharing!");
    showToast("Your file is on the board.");
    dropzone.classList.remove("is-uploading");
    dropzone.classList.add("is-success");
    window.setTimeout(() => dropzone.classList.remove("is-success"), 1600);
  } catch (error) {
    const hasFieldError = showApiErrors(elements.uploadForm, error);
    showFeedback(elements.uploadFeedback, hasFieldError ? "" : error.message || GENERIC_ERROR, !hasFieldError);
    dropzone.classList.remove("is-uploading");
    dropzone.classList.add("is-failed");
    window.setTimeout(() => dropzone.classList.remove("is-failed"), 1800);
  } finally {
    setPending(button, false);
  }
});

elements.uploadFile.addEventListener("change", () => {
  updateSelectedFile(elements.uploadFile.files[0]);
});

elements.uploadSelected.querySelector(".remove-file").addEventListener("click", () => {
  elements.uploadFile.value = "";
  updateSelectedFile(null);
  elements.uploadFile.focus();
});

/* --- Drag & drop ------------------------------------------------- */

elements.uploadDropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  elements.uploadDropzone.classList.add("is-dragging");
});

elements.uploadDropzone.addEventListener("dragleave", (event) => {
  if (!elements.uploadDropzone.contains(event.relatedTarget)) {
    elements.uploadDropzone.classList.remove("is-dragging");
  }
});

elements.uploadDropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.uploadDropzone.classList.remove("is-dragging");
  const [file] = event.dataTransfer.files;
  if (!file) return;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  elements.uploadFile.files = transfer.files;
  updateSelectedFile(file);
});

/* ============================================================
 * Dialogs
 * ============================================================ */

/**
 * Opens the edit dialog prefilled with the item's metadata.
 *
 * @param {Object} item - Item to edit.
 */
function openEditDialog(item) {
  state.editingId = item._id;
  elements.editForm.reset();
  clearFieldErrors(elements.editForm);
  showFeedback(elements.editFeedback, "");
  elements.editTitle.value = item.title || "";
  elements.editDescription.value = item.description || "";
  elements.editDialog.showModal();
  elements.editTitle.focus();
}

/**
 * Opens the delete confirmation dialog for an item.
 *
 * @param {Object} item - Item to remove.
 */
function openDeleteDialog(item) {
  state.deletingId = item._id;
  elements.deleteItemName.textContent = item.title || item.fileName || "this file";
  showFeedback(elements.deleteFeedback, "");
  elements.deleteDialog.showModal();
  elements.deleteDialog.querySelector('[data-close-dialog]').focus();
}

/**
 * Opens the item details dialog with a large preview, full metadata,
 * optional quote attribution, and the open/download action.
 *
 * @param {Object} item - Item to present.
 */
function openDetailDialog(item) {
  const presentation = getFilePresentation(item);
  const fileUrl = getSafeFileUrl(item.fileUrl);

  elements.detailHeading.textContent = item.title || "File details";
  elements.detailPreview.replaceChildren(createPreview(item));
  elements.detailPreview.dataset.fileType = presentation.type;

  const description = typeof item.description === "string" ? item.description.trim() : "";
  elements.detailDescription.textContent = description;
  elements.detailDescription.hidden = !description;

  elements.detailFilename.textContent = item.fileName || "Shared file";
  elements.detailSize.textContent = formatFileSize(item.fileSize);
  elements.detailCreated.textContent = formatDate(item.createdAt) || "—";
  elements.detailUpdated.textContent = formatDate(item.updatedAt) || "—";

  // Optional quote captured when the item was created.
  const extraData = item.extraData && typeof item.extraData === "object" ? item.extraData : {};
  const quote = typeof extraData.quote === "string" ? extraData.quote.trim() : "";
  elements.detailQuoteText.textContent = quote;
  elements.detailQuoteAuthor.textContent = typeof extraData.author === "string" && extraData.author.trim()
    ? `— ${extraData.author}`
    : "";
  elements.detailQuote.hidden = !quote;

  if (fileUrl) {
    elements.detailOpen.href = fileUrl;
    elements.detailOpen.classList.remove("is-disabled");
    elements.detailOpen.removeAttribute("aria-disabled");
  } else {
    elements.detailOpen.removeAttribute("href");
    elements.detailOpen.classList.add("is-disabled");
    elements.detailOpen.setAttribute("aria-disabled", "true");
  }

  elements.detailDialog.showModal();
}

/* --- Edit submission ---------------------------------------------- */

elements.editForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearFieldErrors(elements.editForm);
  showFeedback(elements.editFeedback, "");
  const title = elements.editTitle.value;
  const description = elements.editDescription.value;
  const file = elements.editFile.files[0];
  const firstInvalid = validateMetadata(elements.editForm, title, description);
  const fileError = file ? validateFile(file) : "";
  if (fileError) setFieldError(elements.editForm, "file", fileError);
  if (firstInvalid || fileError) {
    if (firstInvalid) firstInvalid.focus();
    else elements.editFile.focus();
    return;
  }

  const button = elements.editForm.querySelector('[type="submit"]');
  setPending(button, true, "Saving...");
  try {
    const body = new FormData();
    body.append("title", title.trim());
    body.append("description", description.trim());
    if (file) body.append("file", file);
    const item = await request(`/api/items/${encodeURIComponent(state.editingId)}`, {
      method: "PUT",
      body,
    });
    upsertItem(item);
    elements.editDialog.close();
    showToast("Your changes have been saved.");
  } catch (error) {
    const hasFieldError = showApiErrors(elements.editForm, error);
    showFeedback(elements.editFeedback, hasFieldError ? "" : error.message || GENERIC_ERROR, !hasFieldError);
  } finally {
    setPending(button, false);
  }
});

/* --- Delete submission -------------------------------------------- */

elements.deleteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.deletingId) return;
  const id = state.deletingId;
  const button = elements.deleteForm.querySelector('[type="submit"]');
  setPending(button, true, "Removing...");
  showFeedback(elements.deleteFeedback, "");
  try {
    await request(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    removeItem(id);
    if (elements.deleteDialog.open) elements.deleteDialog.close();
    state.deletingId = null;
    showToast("The file has been removed.");
  } catch (error) {
    showFeedback(elements.deleteFeedback, error.message || GENERIC_ERROR, true);
  } finally {
    setPending(button, false);
  }
});

/* --- Dialog close wiring -------------------------------------------- */

document.querySelectorAll("[data-close-dialog]").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
elements.editDialog.addEventListener("close", () => {
  state.editingId = null;
});
elements.deleteDialog.addEventListener("close", () => {
  state.deletingId = null;
});
elements.quoteRefresh.addEventListener("click", loadQuote);

/* ============================================================
 * Socket.IO Realtime Layer
 * ============================================================ */

/**
 * Updates the header live-status pill (state + label).
 *
 * @param {"connecting"|"connected"|"reconnecting"|"offline"} status - State key.
 * @param {string} label - Visible label text.
 */
function setConnectionStatus(status, label) {
  elements.liveStatus.dataset.state = status;
  elements.liveStatus.querySelector(".status-label").textContent = label;
}

/**
 * Initializes the Socket.IO client: connection lifecycle, presence
 * counter, and item CRUD events. Reconnection triggers a list
 * reconciliation so the board never drifts from the server.
 */
function initializeSocket() {
  if (typeof window.io !== "function") {
    setConnectionStatus("offline", "Live updates unavailable");
    return;
  }

  const socket = window.io({
    transports: ["websocket", "polling"],
    reconnection: true,
  });

  socket.on("connect", () => {
    window.clearTimeout(state.connectionTimer);
    setConnectionStatus("connected", "Connected");
    if (state.hasConnected) loadItems({ showError: false });
    state.hasConnected = true;
  });
  socket.on("disconnect", () => {
    setConnectionStatus("reconnecting", "Reconnecting");
    window.clearTimeout(state.connectionTimer);
    state.connectionTimer = window.setTimeout(() => {
      if (!socket.connected) setConnectionStatus("offline", "Live updates paused");
    }, 5000);
  });
  socket.on("connect_error", () => {
    if (!socket.connected) setConnectionStatus("reconnecting", "Reconnecting");
  });
  socket.on("online_users", (payload) => {
    if (Number.isFinite(payload?.count)) {
      elements.connectionCount.textContent = String(payload.count);
    }
  });
  socket.on("item_created", (item) => upsertItem(item, true));
  socket.on("item_updated", (item) => upsertItem(item));
  socket.on("item_deleted", (payload) => removeItem(payload?.id));
}

/* ============================================================
 * Bootstrap
 * ============================================================ */

initializeSocket();
loadItems();
loadQuote();
