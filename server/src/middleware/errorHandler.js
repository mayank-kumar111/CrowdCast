'use strict';

const logger = require('../utils/logger');
const { getRouteLabel } = require('./requestLogger');

const BODY_ERRORS = new Map([
  ['entity.parse.failed', 'Invalid JSON request body.'],
  ['entity.too.large', 'Request body is too large.'],
  ['request.aborted', 'Request was interrupted.'],
  ['request.size.invalid', 'Invalid request body length.'],
  ['encoding.unsupported', 'Unsupported request encoding.'],
  ['charset.unsupported', 'Unsupported request charset.'],
]);

function safeMetadata(value, fallback) {
  return typeof value === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(value) ? value : fallback;
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const candidate = err.statusCode ?? err.status;
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  const parserMessage = BODY_ERRORS.get(err.type);
  const logFields = {
    requestId: req.requestId || null,
    method: req.method,
    route: getRouteLabel(req),
    statusCode: status,
    errorName: safeMetadata(err.name, 'Error'),
    errorCode: safeMetadata(err.code, null),
    // Error messages, stacks, parser bodies and upstream payloads can contain
    // arbitrary visitor data or credentials. Never log them here.
  };

  if (status >= 500) logger.error('http.request_error', logFields);
  else logger.warn('http.request_error', logFields);

  if (Number.isFinite(err.retryAfterSeconds) && err.retryAfterSeconds > 0) {
    res.set('Retry-After', String(Math.min(300, Math.ceil(err.retryAfterSeconds))));
  }

  let message;
  if (parserMessage) message = parserMessage;
  else if (err.code === '23505') {
    message = typeof err.constraint === 'string' && err.constraint.includes('slots')
      ? 'A slot with this date and start time already exists.'
      : 'A duplicate entry was detected. Please check your input.';
  } else if (err.code === '23503') {
    message = 'Referenced record does not exist. Please check your input.';
  } else if (err.code === '23514') {
    message = 'One or more values are outside the allowed range.';
  } else if (status === 502 || status === 503 || status === 504) {
    message = 'A required service is temporarily unavailable. Please try again later.';
  } else if (status >= 500) {
    message = 'An unexpected error occurred. Please try again later.';
  } else {
    // Existing application-controlled 4xx messages remain usable for validation.
    message = typeof err.message === 'string' && err.message ? err.message : 'Request could not be completed.';
  }

  res.status(status).json({
    success: false,
    message,
    ...(req.requestId && { requestId: req.requestId }),
  });
}

module.exports = errorHandler;
