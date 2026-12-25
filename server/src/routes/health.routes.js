const { Router } = require('express');

const router = Router();

// Required contract: GET /api/health -> { "status": "ok" }
router.get('/', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = router;
