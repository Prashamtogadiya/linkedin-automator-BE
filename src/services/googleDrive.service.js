const { google } = require('googleapis');
const { Readable } = require('stream');

// A single OAuth2 client is reused across all Drive operations. googleapis
// caches the access token on the client and only hits oauth2.googleapis.com/token
// when it has expired — so building a fresh client per call (the old behaviour)
// was triggering a token refresh on EVERY upload/download/permission op. Under
// concurrency (two carousels rendering at once) that burst of token requests is
// what produced the intermittent "oauth2.googleapis.com/token failed" errors.
let cachedAuth = null;

function getAuth() {
  if (cachedAuth) return cachedAuth;

  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  const redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('[Drive] GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN must be set.');
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  cachedAuth = oauth2Client;
  return cachedAuth;
}

// Transient network / upstream failures that are safe to retry. Empty-reason
// fetch failures (ECONNRESET, socket hang up, ETIMEDOUT) and Google's 429/5xx
// throttle responses are all retryable — a permanent error like invalid_grant
// is not and is left to bubble immediately.
const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EPIPE',
]);

function isRetryable(err) {
  if (!err) return false;
  if (RETRYABLE_CODES.has(err.code)) return true;
  const status = err?.response?.status || err?.code;
  if ([429, 500, 502, 503, 504].includes(Number(status))) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('socket hang up') ||
    msg.includes('network') ||
    msg.includes('econnreset') ||
    msg.includes('timeout') ||
    msg.includes('eai_again')
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs fn, retrying transient network/throttle failures with exponential backoff. */
async function withRetry(fn, label, attempts = 5) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || i === attempts - 1) throw err;
      // Exponential backoff with jitter, capped at 8s so we recover from a slow
      // network blip without hanging a job forever.
      const backoff = Math.min(500 * 2 ** i, 8000) + Math.floor(Math.random() * 250);
      console.warn(`[Drive] ${label} attempt ${i + 1} failed (${err.code || err.message}); retrying in ${backoff}ms`);
      await sleep(backoff);
    }
  }
  throw lastErr;
}

// Per-request timeout (ms) for googleapis calls. Without it a stalled socket can
// hang far longer than this; with it the call fails fast → withRetry retries.
const DRIVE_TIMEOUT_MS = 45000;

async function uploadImage(imageBuffer, filename, mimeType = 'image/png') {
  const auth = getAuth();
  const drive = google.drive({ version: 'v3', auth });
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;

  let file;
  try {
    // Readable.from must be rebuilt per attempt — a stream cannot be re-read.
    file = await withRetry(
      () =>
        drive.files.create(
          {
            requestBody: {
              name: filename,
              ...(folderId && { parents: [folderId] }),
            },
            media: {
              mimeType,
              body: Readable.from(imageBuffer),
            },
            fields: 'id',
          },
          { timeout: DRIVE_TIMEOUT_MS }
        ),
      'upload'
    );
  } catch (err) {
    const reason = err?.response?.data?.error || err.message;
    if (reason === 'invalid_grant') {
      throw new Error(
        '[Drive] invalid_grant — GOOGLE_DRIVE_REFRESH_TOKEN is expired or does not match the client ID/secret. ' +
          'Regenerate it at https://developers.google.com/oauthplayground (use the SAME client credentials, ' +
          'and set the OAuth consent screen to "In production" so the token does not expire in 7 days).'
      );
    }
    throw new Error(`[Drive] Upload failed: ${reason}`);
  }

  const fileId = file.data.id;

  // Make publicly readable so LinkedIn can download it
  await withRetry(
    () =>
      drive.permissions.create(
        {
          fileId,
          requestBody: { role: 'reader', type: 'anyone' },
        },
        { timeout: DRIVE_TIMEOUT_MS }
      ),
    'permissions'
  );

  // Google's CDN endpoint serves the raw image bytes and is hotlink-friendly
  // (works in <img> tags and server-side fetch). The legacy uc?export=download
  // endpoint now returns 403 for programmatic access.
  const viewUrl = `https://lh3.googleusercontent.com/d/${fileId}`;
  return { fileId, viewUrl };
}

/**
 * Downloads a Drive file's bytes via the authenticated API (NOT the public
 * lh3 hotlink, which Google rate-limits / 429s under load). Returns { buffer, mimeType }.
 * Used by the backend image proxy and by LinkedIn upload.
 */
async function downloadImage(fileId) {
  const drive = google.drive({ version: 'v3', auth: getAuth() });

  // Fetch mime type and bytes in parallel
  const [meta, media] = await withRetry(
    () =>
      Promise.all([
        drive.files.get({ fileId, fields: 'mimeType' }, { timeout: DRIVE_TIMEOUT_MS }),
        drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer', timeout: DRIVE_TIMEOUT_MS }),
      ]),
    'download'
  );

  return {
    buffer: Buffer.from(media.data),
    mimeType: meta.data.mimeType || 'image/png',
  };
}

async function deleteImage(fileId) {
  try {
    const drive = google.drive({ version: 'v3', auth: getAuth() });
    await withRetry(() => drive.files.delete({ fileId }), 'delete');
  } catch (err) {
    console.warn(`[Drive] Could not delete file ${fileId}: ${err.message}`);
  }
}

module.exports = { uploadImage, downloadImage, deleteImage };
