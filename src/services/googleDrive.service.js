const { google } = require('googleapis');
const { Readable } = require('stream');

function getAuth() {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;
  const redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('[Drive] GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, GOOGLE_DRIVE_REFRESH_TOKEN must be set.');
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return oauth2Client;
}

async function uploadImage(imageBuffer, filename, mimeType = 'image/png') {
  const auth = getAuth();
  const drive = google.drive({ version: 'v3', auth });
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;

  let file;
  try {
    file = await drive.files.create({
      requestBody: {
        name: filename,
        ...(folderId && { parents: [folderId] }),
      },
      media: {
        mimeType,
        body: Readable.from(imageBuffer),
      },
      fields: 'id',
    });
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
  await drive.permissions.create({
    fileId,
    requestBody: { role: 'reader', type: 'anyone' },
  });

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
  const [meta, media] = await Promise.all([
    drive.files.get({ fileId, fields: 'mimeType' }),
    drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' }),
  ]);

  return {
    buffer: Buffer.from(media.data),
    mimeType: meta.data.mimeType || 'image/png',
  };
}

async function deleteImage(fileId) {
  try {
    const drive = google.drive({ version: 'v3', auth: getAuth() });
    await drive.files.delete({ fileId });
  } catch (err) {
    console.warn(`[Drive] Could not delete file ${fileId}: ${err.message}`);
  }
}

module.exports = { uploadImage, downloadImage, deleteImage };
