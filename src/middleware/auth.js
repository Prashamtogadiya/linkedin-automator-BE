const jwt = require('jsonwebtoken');

function getJwtSecret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('[Auth] JWT_SECRET not set.');
  return s;
}

/** Verifies the access_token cookie. Sets req.userId and req.linkedinUserId. */
function requireAuth(req, res, next) {
  const token = req.cookies?.access_token;
  if (!token) {
    res.status(401).json({ success: false, message: 'Not authenticated.' });
    return;
  }
  try {
    const payload = jwt.verify(token, getJwtSecret());
    req.userId = payload.userId;
    req.linkedinUserId = payload.linkedinUserId ?? null;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired session.' });
  }
}

/**
 * Must follow requireAuth. Rejects requests where the user has not yet
 * linked a LinkedIn account.
 */
function requireLinkedIn(req, res, next) {
  const { linkedinUserId } = req;
  if (!linkedinUserId) {
    res.status(403).json({
      success: false,
      code: 'LINKEDIN_NOT_LINKED',
      message: 'LinkedIn account not linked. Please connect your LinkedIn account first.',
    });
    return;
  }
  next();
}

module.exports = { requireAuth, requireLinkedIn };
