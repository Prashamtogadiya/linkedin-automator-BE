import axios from 'axios';
import { Token, IToken } from '../models/Token';
import { encrypt, decrypt } from '../utils/encryption';

interface LinkedInTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_token_expires_in: number;
  scope: string;
}

interface LinkedInUserInfo {
  sub: string;
  name: string;
  email: string;
}

export interface OAuthResult {
  token: IToken;
  linkedinUserId: string;
  linkedInPersonUrn: string;
}

export class LinkedInService {
  /**
   * Exchanges an OAuth authorization code for LinkedIn tokens, stores them
   * encrypted, and returns the LinkedIn user ID and URN.
   *
   * @param code - The authorization code from LinkedIn's OAuth redirect.
   * @param userId - The MongoDB user ID to associate with this LinkedIn account.
   */
  static async handleOAuthCallback(code: string, userId: string): Promise<OAuthResult> {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
    const redirectUri = process.env.LINKEDIN_REDIRECT_URI;

    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        '[LinkedIn] OAuth configuration is incomplete. Check LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, and LINKEDIN_REDIRECT_URI.'
      );
    }

    const tokenResponse = await axios.post<LinkedInTokenResponse>(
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

    const userInfoResponse = await axios.get<LinkedInUserInfo>(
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

  static async refreshAccessToken(linkedinUserId: string): Promise<string> {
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
      const tokenResponse = await axios.post<LinkedInTokenResponse>(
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

  static async publishPost(content: string, linkedinUserId: string): Promise<string> {
    const accessToken = await LinkedInService.refreshAccessToken(linkedinUserId);

    const tokenDoc = await Token.findOne({ linkedinUserId });
    if (!tokenDoc) {
      throw new Error('[LinkedIn] No stored token found for user. Cannot publish.');
    }

    const response = await axios.post(
      'https://api.linkedin.com/rest/posts',
      {
        author: tokenDoc.linkedInPersonUrn,
        lifecycleState: 'PUBLISHED',
        visibility: 'PUBLIC',
        commentary: content,
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': '202605',
          'X-Restli-Protocol-Version': '2.0.0',
        },
      }
    );

    const postId = (response.headers['x-restli-id'] as string) || '';
    console.log(`[LinkedIn] Post published for user ${linkedinUserId}. Post ID: ${postId}`);
    return postId;
  }
}
