const { Router } = require('express');
const { getCredit, setStartingCredit } = require('../controllers/credit.controller');
const { requireAuth } = require('../middleware/auth');

const router = Router();

// Shared across all users (one API key) — auth only, no LinkedIn link required.
router.get('/', requireAuth, getCredit);
router.post('/starting', requireAuth, setStartingCredit);

module.exports = router;
