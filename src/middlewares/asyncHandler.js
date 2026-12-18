/**
 * DropLive Backend — Async Handler Wrapper
 * ========================================
 *
 * Eliminates the repetitive `try { ... } catch (error) { next(error) }`
 * boilerplate around asynchronous route handlers.
 *
 * Any exception thrown — or promise rejected — inside the wrapped handler
 * is forwarded to the next error-handling middleware (`errorHandler.js`),
 * which renders the project-wide error envelope.
 *
 * Express 5 already auto-forwards rejected promises at the router level,
 * so the wrapper's main value here is keeping controllers free of outer
 * try/catch noise while preserving the `next(error)` contract expected by
 * unit tests that invoke handlers directly.
 *
 * @module middlewares/asyncHandler
 */

/**
 * Wraps an async Express handler so any thrown or rejected error is
 * forwarded to the next error-handling middleware (errorHandler).
 *
 * @param {(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => Promise<*>} fn
 *        the original async handler
 * @returns {(req: *, res: *, next: *) => Promise<void>} the wrapped handler
 *
 * Signature: (req, res, next) => Promise
 */
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export default asyncHandler;
