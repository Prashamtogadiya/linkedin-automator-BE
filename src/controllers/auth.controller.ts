import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import { User } from '../models/User';
import { LinkedInService } from '../services/linkedin.service';
import { hashToken } from '../utils/encryption';
import { AuthRequest } from '../middleware/auth';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const ACCESS_EXPIRY_SEC = 15 * 60;            // 15 minutes
const REFRESH_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const BCRYPT_ROUNDS = 12;
const MAX_REFRESH_TOKENS = 5;

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------
const registerSchema = z.object({
  email: z.string().email('Invalid email address.'),
  name: z.string().min(1, 'Name is required.').max(100, 'Name too long.').trim(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter.')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.'),
});

const loginSchema = z.object({
  email: z.string().email('Invalid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function getJwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('[Auth] JWT_SECRET env var is not set.');
  return s;
}

function issueAccessToken(userId: string, linkedinUserId: string | null): string {
  return jwt.sign({ userId, linkedinUserId }, getJwtSecret(), {
    expiresIn: ACCESS_EXPIRY_SEC,
  });
}

function setAccessCookie(res: Response, token: string): void {
  res.cookie(ACCESS_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: ACCESS_EXPIRY_SEC * 1000,
    path: '/',
  });
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: REFRESH_EXPIRY_MS,
    path: '/api/auth/refresh',
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth/refresh' });
}

async function issueAndStoreRefreshToken(userId: string): Promise<string> {
  const rawToken = randomBytes(64).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_EXPIRY_MS);

  const user = await User.findById(userId);
  if (!user) throw new Error('[Auth] User not found while issuing refresh token.');

  // Drop expired tokens, enforce device cap, push new entry
  const valid = user.refreshTokens.filter((t) => t.expiresAt > now);
  if (valid.length >= MAX_REFRESH_TOKENS) valid.shift();
  valid.push({ tokenHash, createdAt: now, expiresAt });
  user.refreshTokens = valid;
  await user.save();

  return rawToken;
}

// ---------------------------------------------------------------------------
// POST /api/auth/register
// Header: x-register-secret — must match REGISTER_SECRET env var
// ---------------------------------------------------------------------------
export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const registerSecret = process.env.REGISTER_SECRET;
    if (!registerSecret) {
      res.status(500).json({ success: false, message: 'Registration is not enabled on this server.' });
      return;
    }

    const provided = req.headers['x-register-secret'] as string | undefined;
    if (!provided || provided !== registerSecret) {
      res.status(403).json({ success: false, message: 'Invalid registration token.' });
      return;
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.errors.map((e) => ({
          field: e.path.join('.'),
          message: e.message,
        })),
      });
      return;
    }

    const { email, name, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();

    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      res.status(409).json({ success: false, message: 'An account with this email already exists.' });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await User.create({
      email: normalizedEmail,
      name,
      password: hashedPassword,
      linkedinUserId: null,
      linkedinPersonUrn: null,
      refreshTokens: [],
    });

    console.log(`[Auth] New user registered: ${user.email} (${user._id})`);
    res.status(201).json({ success: true, message: 'Account created. Please log in.' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] register failed: ${message}`);
    res.status(500).json({
      success: false,
      message: 'Registration failed.',
      error: process.env.NODE_ENV !== 'production' ? message : undefined,
    });
  }
};

// ---------------------------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------------------------
export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid email or password format.' });
      return;
    }

    const { email, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();

    const user = await User.findOne({ email: normalizedEmail });

    // Always run bcrypt to prevent timing-based user enumeration
    const dummyHash = '$2b$12$invalidhashtopreventtimingattacksaaaaaaaaaaaaaaaaaaaaa';
    const isValid = user
      ? await bcrypt.compare(password, user.password)
      : await bcrypt.compare(password, dummyHash).then(() => false);

    if (!user || !isValid) {
      res.status(401).json({ success: false, message: 'Invalid email or password.' });
      return;
    }

    const userId = String(user._id);
    const accessToken = issueAccessToken(userId, user.linkedinUserId ?? null);
    const rawRefresh = await issueAndStoreRefreshToken(userId);

    setAccessCookie(res, accessToken);
    setRefreshCookie(res, rawRefresh);

    console.log(`[Auth] User logged in: ${user.email} (${userId})`);
    res.status(200).json({
      success: true,
      message: 'Logged in.',
      data: {
        userId,
        email: user.email,
        name: user.name,
        linkedinUserId: user.linkedinUserId ?? null,
        hasLinkedIn: !!user.linkedinUserId,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] login failed: ${message}`);
    res.status(500).json({
      success: false,
      message: 'Login failed.',
      error: process.env.NODE_ENV !== 'production' ? message : undefined,
    });
  }
};

// ---------------------------------------------------------------------------
// POST /api/auth/refresh
// Uses the httpOnly refresh_token cookie (restricted to this path).
// Issues a new access token + rotates the refresh token.
// ---------------------------------------------------------------------------
export const refreshToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!rawToken) {
      res.status(401).json({ success: false, message: 'No refresh token provided.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const user = await User.findOne({
      'refreshTokens.tokenHash': tokenHash,
      'refreshTokens.expiresAt': { $gt: now },
    });

    if (!user) {
      clearAuthCookies(res);
      res.status(401).json({ success: false, message: 'Invalid or expired refresh token.' });
      return;
    }

    // Rotate: revoke old token, issue new one
    await User.findByIdAndUpdate(user._id, {
      $pull: { refreshTokens: { tokenHash } },
    });

    const userId = String(user._id);
    const newAccessToken = issueAccessToken(userId, user.linkedinUserId ?? null);
    const newRawRefresh = await issueAndStoreRefreshToken(userId);

    setAccessCookie(res, newAccessToken);
    setRefreshCookie(res, newRawRefresh);

    res.status(200).json({
      success: true,
      data: {
        userId,
        email: user.email,
        name: user.name,
        linkedinUserId: user.linkedinUserId ?? null,
        hasLinkedIn: !!user.linkedinUserId,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] refreshToken failed: ${message}`);
    res.status(500).json({ success: false, message: 'Token refresh failed.' });
  }
};

// ---------------------------------------------------------------------------
// POST /api/auth/logout
// Revokes the current refresh token and clears all auth cookies.
// ---------------------------------------------------------------------------
export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (rawToken) {
      const tokenHash = hashToken(rawToken);
      await User.updateOne(
        { 'refreshTokens.tokenHash': tokenHash },
        { $pull: { refreshTokens: { tokenHash } } }
      );
    }
  } catch {
    // Best-effort revocation — always clear cookies
  } finally {
    clearAuthCookies(res);
    res.status(200).json({ success: true, message: 'Logged out.' });
  }
};

// ---------------------------------------------------------------------------
// GET /api/auth/me
// Returns the current user from the access_token cookie.
// ---------------------------------------------------------------------------
export const getMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.cookies?.[ACCESS_COOKIE] as string | undefined;
    if (!token) {
      res.status(401).json({ success: false, message: 'Not authenticated.' });
      return;
    }

    let payload: { userId: string; linkedinUserId: string | null };
    try {
      payload = jwt.verify(token, getJwtSecret()) as typeof payload;
    } catch {
      res.status(401).json({ success: false, message: 'Invalid or expired session.' });
      return;
    }

    const user = await User.findById(payload.userId).select('email name linkedinUserId');
    if (!user) {
      clearAuthCookies(res);
      res.status(401).json({ success: false, message: 'User not found.' });
      return;
    }

    res.status(200).json({
      success: true,
      data: {
        userId: payload.userId,
        email: user.email,
        name: user.name,
        linkedinUserId: user.linkedinUserId ?? null,
        hasLinkedIn: !!user.linkedinUserId,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] getMe failed: ${message}`);
    res.status(500).json({ success: false, message: 'Failed to fetch user info.' });
  }
};

// ---------------------------------------------------------------------------
// GET /api/auth/linkedin/connect
// Initiates LinkedIn OAuth for account linking. Must be authenticated.
// The user's ID is embedded in a short-lived state JWT so we know who to
// link the LinkedIn account to when the OAuth callback arrives.
// ---------------------------------------------------------------------------
export const initiateLinkedIn = (req: Request, res: Response): void => {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  try {
    const accessToken = req.cookies?.[ACCESS_COOKIE] as string | undefined;
    if (!accessToken) {
      res.redirect(`${frontendUrl}?linkedin=error&reason=not_authenticated`);
      return;
    }

    let payload: { userId: string };
    try {
      payload = jwt.verify(accessToken, getJwtSecret()) as typeof payload;
    } catch {
      res.redirect(`${frontendUrl}?linkedin=error&reason=session_expired`);
      return;
    }

    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const redirectUri = process.env.LINKEDIN_REDIRECT_URI;
    if (!clientId || !redirectUri) {
      res.redirect(`${frontendUrl}?linkedin=error&reason=oauth_not_configured`);
      return;
    }

    // Short-lived state JWT carries the userId through the OAuth round-trip
    const state = jwt.sign({ userId: payload.userId }, getJwtSecret(), { expiresIn: '5m' });

    const oauthUrl =
      `https://www.linkedin.com/oauth/v2/authorization` +
      `?response_type=code` +
      `&client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&scope=${encodeURIComponent('openid profile w_member_social')}` +
      `&state=${encodeURIComponent(state)}`;

    res.redirect(oauthUrl);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] initiateLinkedIn failed: ${message}`);
    res.redirect(`${frontendUrl}?linkedin=error&reason=${encodeURIComponent(message)}`);
  }
};

// ---------------------------------------------------------------------------
// GET /api/auth/linkedin/callback
// Completes LinkedIn OAuth, links the account to the logged-in user, and
// issues a fresh access token that includes the new linkedinUserId.
// ---------------------------------------------------------------------------
export const linkedinCallback = async (req: Request, res: Response): Promise<void> => {
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

  try {
    const code = req.query.code as string | undefined;
    const stateParam = req.query.state as string | undefined;
    const errorParam = req.query.error as string | undefined;

    if (errorParam) {
      const desc = (req.query.error_description as string) || errorParam;
      console.error(`[Auth] LinkedIn OAuth error: ${errorParam} — ${desc}`);
      res.redirect(`${frontendUrl}?linkedin=error&reason=${encodeURIComponent(errorParam)}`);
      return;
    }

    if (!code || !stateParam) {
      res.redirect(`${frontendUrl}?linkedin=error&reason=missing_params`);
      return;
    }

    // Verify the state JWT to get the userId
    let statePayload: { userId: string };
    try {
      statePayload = jwt.verify(stateParam, getJwtSecret()) as typeof statePayload;
    } catch {
      res.redirect(`${frontendUrl}?linkedin=error&reason=invalid_state`);
      return;
    }

    const { userId } = statePayload;

    // Exchange code for LinkedIn tokens and retrieve LinkedIn user info
    const { linkedinUserId, linkedInPersonUrn } = await LinkedInService.handleOAuthCallback(
      code,
      userId
    );

    // Persist the LinkedIn identity on the user record
    await User.findByIdAndUpdate(userId, { linkedinUserId, linkedinPersonUrn: linkedInPersonUrn });

    // Issue a fresh access token that now carries the linkedinUserId
    const newAccessToken = issueAccessToken(userId, linkedinUserId);
    setAccessCookie(res, newAccessToken);

    console.log(`[Auth] LinkedIn linked for user ${userId}: ${linkedinUserId}`);
    res.redirect(`${frontendUrl}?linkedin=success`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Auth] linkedinCallback failed: ${message}`);
    res.redirect(`${frontendUrl}?linkedin=error&reason=${encodeURIComponent(message)}`);
  }
};
