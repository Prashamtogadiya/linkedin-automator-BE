import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthRequest extends Request {
  userId: string;
  linkedinUserId: string | null;
}

function getJwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('[Auth] JWT_SECRET not set.');
  return s;
}

/** Verifies the access_token cookie. Sets req.userId and req.linkedinUserId. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.access_token as string | undefined;
  if (!token) {
    res.status(401).json({ success: false, message: 'Not authenticated.' });
    return;
  }
  try {
    const payload = jwt.verify(token, getJwtSecret()) as {
      userId: string;
      linkedinUserId: string | null;
    };
    (req as AuthRequest).userId = payload.userId;
    (req as AuthRequest).linkedinUserId = payload.linkedinUserId ?? null;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired session.' });
  }
}

/**
 * Must follow requireAuth. Rejects requests where the user has not yet
 * linked a LinkedIn account.
 */
export function requireLinkedIn(req: Request, res: Response, next: NextFunction): void {
  const { linkedinUserId } = req as AuthRequest;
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
