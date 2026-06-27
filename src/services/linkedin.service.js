const axios = require('axios');
const { Token } = require('../models/Token');
const { encrypt, decrypt } = require('../utils/encryption');
const { downloadImage } = require('./googleDrive.service');

class LinkedInService {
  /**
   * Exchanges an OAuth authorization code for LinkedIn tokens, stores them
   * encrypted, and returns the LinkedIn user ID and URN.
   *
   * @param {string} code - The authorization code from LinkedIn's OAuth redirect.
   * @param {string} userId - The MongoDB user ID to associate with this LinkedIn account.
   */
  static async handleOAuthCallback(code, userId) {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
    const redirectUri = process.env.LINKEDIN_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        '[LinkedIn] OAuth configuration is incomplete. Check LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, and LINKEDIN_REDIRECT_URI.'
      );
    }

    const tokenResponse = await axios.post(
      'https://www.linkedin.com/oauth/v2/accessToken',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    const { access_token, refresh_token } = tokenResponse.data;

    const userInfoResponse = await axios.get(
      'https://api.linkedin.com/v2/userinfo',
      { headers: { Authorization: `Bearer ${access_token}` } }
    );

    const { sub } = userInfoResponse.data;
    const personUrn = `urn:li:person:${sub}`;

    // Store encrypted tokens
    const tokenDoc = await Token.findOneAndUpdate(
      { linkedinUserId: sub },
      {
        userId,
        linkedinUserId: sub,
        platform: 'linkedin',
        accessToken: encrypt(access_token),
        // LinkedIn only issues a refresh_token to apps approved for it. Store
        // an empty string when absent rather than crashing the encrypt step.
        refreshToken: refresh_token ? encrypt(refresh_token) : '',
        linkedInPersonUrn: personUrn,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    if (!tokenDoc) throw new Error('[LinkedIn] Failed to upsert token document.');

    console.log(`[LinkedIn] OAuth callback processed. User: ${sub} URN: ${personUrn}`);
    return { token: tokenDoc, linkedinUserId: sub, linkedInPersonUrn: personUrn };
  }

  static async refreshAccessToken(linkedinUserId) {
    const tokenDoc = await Token.findOne({ linkedinUserId });
    if (!tokenDoc) {
      throw new Error('[LinkedIn] No stored token found for user. Please re-link your LinkedIn account.');
    }

    // No refresh token on file (LinkedIn didn't issue one) — use the stored
    // long-lived access token directly until it expires.
    if (!tokenDoc.refreshToken) {
      return decrypt(tokenDoc.accessToken);
    }

    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error('[LinkedIn] OAuth configuration is incomplete.');
    }

    try {
      const tokenResponse = await axios.post(
        'https://www.linkedin.com/oauth/v2/accessToken',
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: decrypt(tokenDoc.refreshToken),
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      );

      const { access_token, refresh_token } = tokenResponse.data;

      tokenDoc.accessToken = encrypt(access_token);
      if (refresh_token) tokenDoc.refreshToken = encrypt(refresh_token);
      await tokenDoc.save();

      console.log(`[LinkedIn] Access token refreshed for user: ${linkedinUserId}`);
      return access_token;
    } catch {
      // Fall back to existing access token if refresh fails
      console.warn('[LinkedIn] Token refresh failed. Using existing access token.');
      return decrypt(tokenDoc.accessToken);
    }
  }

  /**
   * Uploads a Drive-stored image to LinkedIn via the 2-step
   * initializeUpload → PUT binary flow. Pulls the bytes through the
   * authenticated Drive API (not the rate-limited public hotlink).
   * Returns the LinkedIn image URN (e.g. "urn:li:image:C5522AQH...").
   */
  static async uploadImageToLinkedIn(fileId, linkedinUserId, accessToken) {
    const tokenDoc = await Token.findOne({ linkedinUserId });
    if (!tokenDoc) throw new Error('[LinkedIn] No stored token found for user.');

    // Step 1: Initialize upload
    const initResponse = await axios.post(
      'https://api.linkedin.com/rest/images?action=initializeUpload',
      { initializeUploadRequest: { owner: tokenDoc.linkedInPersonUrn } },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': '202605',
          'X-Restli-Protocol-Version': '2.0.0',
        },
      }
    );

    const { uploadUrl, image: imageUrn } = initResponse.data.value;

    // Step 2: Pull bytes via authenticated Drive API, PUT to LinkedIn's pre-signed URL
    const { buffer } = await downloadImage(fileId);
    await axios.put(uploadUrl, buffer, {
      headers: { 'Content-Type': 'application/octet-stream' },
    });

    console.log(`[LinkedIn] Image uploaded. URN: ${imageUrn}`);
    return imageUrn;
  }

  static async publishPost(content, linkedinUserId, imageFileId = null) {
    const accessToken = await LinkedInService.refreshAccessToken(linkedinUserId);

    const tokenDoc = await Token.findOne({ linkedinUserId });
    if (!tokenDoc) {
      throw new Error('[LinkedIn] No stored token found for user. Cannot publish.');
    }

    let imageUrn = null;
    if (imageFileId) {
      try {
        imageUrn = await LinkedInService.uploadImageToLinkedIn(imageFileId, linkedinUserId, accessToken);
      } catch (err) {
        console.warn(`[LinkedIn] Image upload failed, publishing text-only: ${err.message}`);
      }
    }

    const body = {
      author: tokenDoc.linkedInPersonUrn,
      lifecycleState: 'PUBLISHED',
      visibility: 'PUBLIC',
      commentary: content,
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
    };

    if (imageUrn) {
      body.content = { media: { id: imageUrn } };
    }

    const response = await axios.post(
      'https://api.linkedin.com/rest/posts',
      body,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': '202605',
          'X-Restli-Protocol-Version': '2.0.0',
        },
      }
    );

    const linkedinPostId = response.headers['x-restli-id'] || '';
    console.log(`[LinkedIn] Post published for user ${linkedinUserId}. Post ID: ${linkedinPostId}`);
    return { linkedinPostId, imageUrn };
  }

  // LinkedIn rejects/ignores documents over 100MB or with 0 bytes. We cap well
  // under the hard limit; a carousel PDF should never approach this.
  static MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;

  /**
   * Polls a freshly-uploaded document until LinkedIn finishes processing it.
   *
   * THIS IS THE FIX FOR THE SILENT-DROP BUG: document processing is async. If we
   * create the post while the document is still PROCESSING/WAITING_UPLOAD,
   * LinkedIn publishes the commentary (caption) WITHOUT the document and returns
   * 201 with no error — the carousel just vanishes. We wait for AVAILABLE first,
   * and throw (→ post marked FAILED) instead of silently shipping a text-only post.
   */
  static async waitForDocumentReady(documentUrn, headers, { attempts = 12, delayMs = 2500 } = {}) {
    const url = `https://api.linkedin.com/rest/documents/${encodeURIComponent(documentUrn)}`;
    let lastStatus = 'UNKNOWN';
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await axios.get(url, { headers });
        lastStatus = res.data?.status || lastStatus;
        if (lastStatus === 'AVAILABLE') return;
        // PROCESSING_FAILED is terminal — stop early.
        if (lastStatus === 'PROCESSING_FAILED') {
          throw new Error('[LinkedIn] Document processing failed on LinkedIn.');
        }
      } catch (err) {
        // A transient GET error shouldn't abort the wait; only the terminal
        // PROCESSING_FAILED above is fatal. Log and keep polling.
        if (err.message && err.message.includes('processing failed')) throw err;
        console.warn(`[LinkedIn] Document status check ${i + 1}/${attempts} errored: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
    throw new Error(
      `[LinkedIn] Document not ready after ${attempts} checks (last status: ${lastStatus}). ` +
        'Aborting publish so the carousel is not posted as a caption-only text post.'
    );
  }

  /**
   * Uploads a PDF via the Documents API (2-step initializeUpload → PUT) and
   * publishes a document ("carousel") post. Uses the same w_member_social scope
   * as image posts. Returns { linkedinPostId, documentUrn }.
   */
  static async publishDocumentPost(content, linkedinUserId, pdfBuffer, title = 'Carousel') {
    // Guard against a corrupt/empty render silently producing a caption-only post.
    if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
      throw new Error('[LinkedIn] Carousel PDF is empty — render produced no document. Aborting publish.');
    }
    if (pdfBuffer.length > LinkedInService.MAX_DOCUMENT_BYTES) {
      throw new Error(
        `[LinkedIn] Carousel PDF is ${(pdfBuffer.length / 1024 / 1024).toFixed(1)}MB, over the ` +
          `${LinkedInService.MAX_DOCUMENT_BYTES / 1024 / 1024}MB document limit. Aborting publish.`
      );
    }

    const accessToken = await LinkedInService.refreshAccessToken(linkedinUserId);
    const tokenDoc = await Token.findOne({ linkedinUserId });
    if (!tokenDoc) throw new Error('[LinkedIn] No stored token found for user. Cannot publish.');

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'LinkedIn-Version': '202605',
      'X-Restli-Protocol-Version': '2.0.0',
    };

    // Step 1: initialize document upload
    const initResponse = await axios.post(
      'https://api.linkedin.com/rest/documents?action=initializeUpload',
      { initializeUploadRequest: { owner: tokenDoc.linkedInPersonUrn } },
      { headers }
    );
    const { uploadUrl, document: documentUrn } = initResponse.data.value;
    if (!uploadUrl || !documentUrn) {
      throw new Error('[LinkedIn] Document upload init returned no uploadUrl/URN.');
    }

    // Step 2: PUT the PDF bytes to the pre-signed URL. Validate the status code
    // explicitly — a non-2xx here previously slipped through and left us creating
    // a post against a document that was never stored.
    const putRes = await axios.put(uploadUrl, pdfBuffer, {
      headers: { 'Content-Type': 'application/octet-stream' },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      // Don't let axios throw on its own — we want a clear, attributable error.
      validateStatus: () => true,
    });
    if (putRes.status < 200 || putRes.status >= 300) {
      throw new Error(`[LinkedIn] Document byte upload failed (HTTP ${putRes.status}).`);
    }

    // Step 2.5 (THE FIX): wait until LinkedIn reports the document AVAILABLE.
    await LinkedInService.waitForDocumentReady(documentUrn, headers);

    // Step 3: create the post referencing the now-processed document
    const body = {
      author: tokenDoc.linkedInPersonUrn,
      lifecycleState: 'PUBLISHED',
      visibility: 'PUBLIC',
      commentary: content,
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      content: { media: { id: documentUrn, title: String(title).slice(0, 100) } },
    };

    const response = await axios.post('https://api.linkedin.com/rest/posts', body, { headers });
    const linkedinPostId = response.headers['x-restli-id'] || '';
    console.log(`[LinkedIn] Document post published for ${linkedinUserId}. Post ID: ${linkedinPostId}`);
    return { linkedinPostId, documentUrn };
  }
}

module.exports = { LinkedInService };
