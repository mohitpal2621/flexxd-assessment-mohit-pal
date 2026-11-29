// An error the client caused or can act on. The error handler in app.js turns
// it into `{ error: { code, message, details? } }` with this HTTP status.
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
