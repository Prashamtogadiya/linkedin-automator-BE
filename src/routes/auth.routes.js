const { Router } = require('express');
const {
  register,
  login,
  refreshToken,
  logout,
  getMe,
  initiateLinkedIn,
  linkedinCallback,
} = require('../controllers/auth.controller');

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/refresh', refreshToken);
router.post('/logout', logout);
router.get('/me', getMe);

// LinkedIn account linking (requires authenticated user — checked inside handler
// so the callback can issue a browser redirect instead of a JSON 401)
router.get('/linkedin/connect', initiateLinkedIn);
router.get('/linkedin/callback', linkedinCallback);

module.exports = router;
