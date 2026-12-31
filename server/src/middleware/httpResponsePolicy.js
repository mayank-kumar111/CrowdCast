'use strict';

// The Express server serves API responses, not static versioned assets.
// Prevent browser/shared HTTP caches from retaining API data, including errors.
function httpResponsePolicy(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function notFound(req, res) {
  // Paths can contain ticket and booking identifiers. Do not reflect them.
  res.status(404).json({
    success: false,
    message: 'Route not found.',
    ...(req.requestId && { requestId: req.requestId }),
  });
}

module.exports = { httpResponsePolicy, notFound };
