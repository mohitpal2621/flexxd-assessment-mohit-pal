import express from 'express';
import { ApiError } from './errors.js';
import { createStore } from './store.js';

// `clock` and `logger` are injectable so tests can move time forward and keep
// their output quiet.
export function createApp({ store = createStore(), clock = () => new Date(), logger = console } = {}) {
  const app = express();
  app.use(express.json());

  app.use((req, res) => {
    sendError(res, 404, 'ROUTE_NOT_FOUND', `${req.method} ${req.path} does not exist.`);
  });

  // Express recognises an error handler by its four parameters, so `next` stays.
  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      return sendError(res, err.status, err.code, err.message, err.details);
    }
    if (err.type === 'entity.parse.failed') {
      return sendError(res, 400, 'INVALID_JSON', 'The request body is not valid JSON.');
    }
    if (err.expose && err.status) {
      return sendError(res, err.status, 'BAD_REQUEST', err.message);
    }
    logger.error(err);
    return sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side.');
  });

  return app;
}

function sendError(res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details && { details }) } });
}
