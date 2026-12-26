function notFound(req, res) {
  res.status(404).json({ error: `Not found: ${req.method} ${req.originalUrl}` });
}

// Known Prisma error codes mapped to clean HTTP responses — without this a
// FK violation (e.g. chat on a deleted match) leaks a raw Prisma error as 500.
const PRISMA_STATUS = {
  P2002: { status: 409, message: 'A conflicting record already exists' },
  P2003: { status: 404, message: 'Referenced resource not found' },
  P2025: { status: 404, message: 'Record not found' },
};

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  console.error('[error]', err);

  const mapped = PRISMA_STATUS[err.code];
  if (mapped) {
    return res.status(mapped.status).json({ error: mapped.message });
  }

  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600
    ? err.status
    : 500;
  // Client errors carry a safe, intentional message; 5xx details stay in the
  // server log only (no schema/SQL internals leaked to clients).
  const message = status < 500 ? err.message || 'Request failed' : 'Internal server error';
  res.status(status).json({ error: message });
}

module.exports = { notFound, errorHandler };
