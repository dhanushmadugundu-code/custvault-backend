/**
 * CustVault — Order Request Portal
 * File: middleware/errorMiddleware.js
 * Owner: Member 4 — Authorization Middleware & Error Handling
 * Responsibility: Translates Mongoose, MongoDB duplicate-key, JSON parsing, size-limit, and server errors into safe JSON responses.
 */
// Express 4-arg centralized error handler (never leaks stack traces to clients)
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = err.statusCode || err.status || 500;
  let message = err.message || 'Internal server error.';

  if (err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid record ID format.';
  } else if (err.code === 11000) {
    statusCode = 409;
    const keyObj = err.keyValue || err.keyPattern || {};
    if (Object.prototype.hasOwnProperty.call(keyObj, 'customerCode')) {
      const code = err.keyValue && err.keyValue.customerCode;
      message = code
        ? `Order ID "${code}" is already registered.`
        : 'This Order ID is already registered.';
    } else if (
      Object.prototype.hasOwnProperty.call(keyObj, 'slot') ||
      Object.prototype.hasOwnProperty.call(keyObj, 'role')
    ) {
      message = 'An admin account already exists. Only one admin account is permitted.';
    } else if (Object.prototype.hasOwnProperty.call(keyObj, 'email')) {
      message = 'An account with this email already exists.';
    } else {
      const fields = Object.keys(keyObj);
      message = fields.length
        ? `Duplicate value entered for: ${fields.join(', ')}.`
        : 'Duplicate value entered.';
    }
  } else if (err.name === 'ValidationError') {
    statusCode = 400;
    message = Object.values(err.errors)
      .map((val) => val.message)
      .join(' ');
  } else if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Invalid JSON payload.';
  } else if (err.type === 'entity.too.large') {
    statusCode = 413;
    message = 'Request payload exceeds the 10KB limit.';
  } else if (statusCode >= 500) {
    console.error('[Server Error]', err);
    message =
      process.env.NODE_ENV === 'production'
        ? 'Internal server error.'
        : err.message || 'Internal server error.';
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
};

module.exports = errorHandler;
