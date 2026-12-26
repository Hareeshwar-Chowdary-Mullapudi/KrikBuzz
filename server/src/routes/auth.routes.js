const { Router } = require('express');
const authController = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createRateLimiter } = require('../middleware/rateLimit');
const { signupSchema, loginSchema } = require('../validation/schemas');

const router = Router();

// Brute-force protection per IP (separate buckets so logins don't eat the
// signup allowance; bcrypt's own cost keeps each attempt expensive).
const loginLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Too many login attempts — try again in a minute',
});
const signupLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  message: 'Too many signups — try again in a minute',
});

router.post('/signup', signupLimiter, validate(signupSchema), authController.signup);
router.post('/login', loginLimiter, validate(loginSchema), authController.login);
router.get('/me', requireAuth, authController.me);

module.exports = router;
