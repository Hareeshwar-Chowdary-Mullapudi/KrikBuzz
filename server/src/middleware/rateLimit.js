/**
 * Tiny in-memory sliding-window rate limiter (Redis-free, per instance).
 *
 * Each limiter keeps key -> timestamps and sweeps expired entries on every
 * hit, so memory stays bounded by ACTIVE keys only. Multi-instance
 * deployments would move this to a shared store — see docs/scaling.md.
 */
function createRateLimiter({ windowMs, max, message }) {
  const hits = new Map();

  function hit(key) {
    const now = Date.now();
    const stamps = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (stamps.length >= max) {
      hits.set(key, stamps);
      return false;
    }
    stamps.push(now);
    hits.set(key, stamps);
    return true;
  }

  // Periodic sweep so keys that stopped hitting don't linger forever.
  const sweeper = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, stamps] of hits) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }, windowMs);
  sweeper.unref(); // never keep the process alive for housekeeping

  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    if (!hit(key)) {
      return res.status(429).json({ error: message || 'Too many requests — slow down' });
    }
    next();
  };
}

module.exports = { createRateLimiter };
