import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

const COOKIE_NAME = 'li_auth';

export interface AuthRequest extends Request {
  linkedinUserId: string;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[COOKIE_NAME] as string | undefined;

  if (!token) {
    res.status(401).json({ success: false, message: 'Not authenticated.' });
    return;
  }

  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET not set');

    const payload = jwt.verify(token, secret) as { linkedinUserId: string };
    (req as AuthRequest).linkedinUserId = payload.linkedinUserId;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired session.' });
  }
}
