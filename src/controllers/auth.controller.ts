import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { LinkedInService } from '../services/linkedin.service';

const COOKIE_NAME = 'li_auth';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('[Auth] JWT_SECRET env var is not set.');
  return secret;
}

/**
 * GET /api/auth/linkedin/callback
 * Handles the LinkedIn OAuth2 redirect. Exchanges code for tokens,
 * generates a JWT session cookie, redirects to frontend.
 */
export const linkedinCallback = async (req: Request, res: Response): Promise<void> => {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  try {
    const code = req.query.code as string | undefined;

    if (!code) {
      res.redirect(`${frontendUrl}?auth=error&reason=missing_code`);
      return;
    }

    const errorParam = req.query.error as string | undefined;
    if (errorParam) {
      const errorDescription = req.query.error_description as string || 'Unknown error';
      console.error(`[Auth] LinkedIn OAuth error: ${errorParam} — ${errorDescription}`);
      res.redirect(`${frontendUrl}?auth=error&reason=${encodeURIComponent(errorParam)}`);
      return;
    }

    const { linkedinUserId } = await LinkedInService.handleOAuthCallback(code);

    const token = jwt.sign({ linkedinUserId }, getJwtSecret(), { expiresIn: '7d' });

    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE_MS,
      path: '/',
    });

    console.log(`[Auth] LinkedIn OAuth completed for user: ${linkedinUserId}`);
    res.redirect(`${frontendUrl}?auth=success`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] LinkedIn OAuth callback failed: ${message}`);
    res.redirect(`${frontendUrl}?auth=error&reason=${encodeURIComponent(message)}`);
  }
};

/**
 * GET /api/auth/me
 * Returns the current authenticated user's LinkedIn ID from the JWT cookie.
 * Returns 401 if no valid session exists.
 */
export const getMe = (req: Request, res: Response): void => {
  try {
    const token = req.cookies?.[COOKIE_NAME] as string | undefined;
    if (!token) {
      res.status(401).json({ success: false, message: 'Not authenticated.' });
      return;
    }

    const payload = jwt.verify(token, getJwtSecret()) as { linkedinUserId: string };
    res.status(200).json({ success: true, data: { linkedinUserId: payload.linkedinUserId } });
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired session.' });
  }
};

/**
 * POST /api/auth/logout
 * Clears the session cookie.
 */
export const logout = (_req: Request, res: Response): void => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.status(200).json({ success: true, message: 'Logged out.' });
};
