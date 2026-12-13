import { ApiError } from '../lib/http.js';

export function notFoundHandler(req, _res, next) {
  next(new ApiError(404, `No route for ${req.method} ${req.originalUrl}`, 'not_found'));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = err.status || 500;
  let message = err.message || 'Something went wrong.';
  let code = err.code || 'internal_error';
  let details = err.details;

  if (err.name === 'ValidationError') {
    status = 400;
    code = 'validation_error';
    message = 'Some fields need attention.';
    details = Object.fromEntries(
      Object.entries(err.errors || {}).map(([k, v]) => [k, v.message]),
    );
  } else if (err.name === 'CastError') {
    status = 400;
    code = 'invalid_id';
    message = 'That identifier is not valid.';
  } else if (err.code === 11000) {
    status = 409;
    code = 'duplicate';
    const field = Object.keys(err.keyPattern || {})[0] || 'value';
    message = `That ${field.replace(/Lower$/, '')} is already in use.`;
  } else if (err.name === 'ZodError') {
    status = 400;
    code = 'validation_error';
    message = 'Some fields need attention.';
    details = Object.fromEntries((err.issues || []).map((i) => [i.path.join('.'), i.message]));
  } else if (err.type === 'entity.too.large') {
    status = 413;
    code = 'payload_too_large';
    message = 'That upload is too large.';
  }

  if (status >= 500) {
    req.log?.error({ err, requestId: req.id }, 'unhandled_error');
    if (process.env.NODE_ENV === 'production') message = 'Something went wrong on our side. Please try again.';
  }

  res.status(status).json({
    error: { code, message, details, requestId: req.id },
  });
}
