const axios = require('axios');
const { Post } = require('../models/Post');
const { Token } = require('../models/Token');
const { LinkedInService } = require('./linkedin.service');

const LINKEDIN_VERSION = '202605';
const SYNC_WINDOW_DAYS = 30; // only refresh metrics for posts younger than this
const MIN_DATA_POINTS = 4; // below this, fall back to the static best-time heuristic

// Static fallback when there isn't enough engagement data yet (Tue/Wed/Thu, 9am).
const HEURISTIC_BEST_TIMES = {
  source: 'heuristic',
  suggestion: 'Tue–Thu, around 9:00 AM (general best practice — not yet personalised).',
  slots: [
    { day: 2, hour: 9 },
    { day: 3, hour: 9 },
    { day: 4, hour: 9 },
  ],
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Maps an axios error to a stable reason code the UI keys off:
 *  - 'no_scope'    → 401/403: token lacks r_member_social or product not approved.
 *  - 'unsupported' → 400/404: endpoint/URN not readable for this post type.
 *  - 'error'       → anything else (transient/network).
 */
function classifyError(err) {
  const status = err?.response?.status;
  if (status === 401 || status === 403) return 'no_scope';
  if (status === 400 || status === 404) return 'unsupported';
  return 'error';
}

class AnalyticsService {
  /**
   * Reads social-action counts (likes + comments) for one post URN.
   * Returns { likes, comments } or throws (caller classifies the failure).
   * NOTE: impressions/CTR are intentionally absent — LinkedIn does not expose
   * them for personal-profile posts without Marketing partner approval.
   */
  static async fetchSocialActionCounts(urn, accessToken) {
    const res = await axios.get(
      `https://api.linkedin.com/rest/socialActions/${encodeURIComponent(urn)}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'LinkedIn-Version': LINKEDIN_VERSION,
          'X-Restli-Protocol-Version': '2.0.0',
        },
      }
    );
    const data = res.data || {};
    const likes =
      data.likesSummary?.totalLikes ??
      data.likesSummary?.aggregatedTotalLikes ??
      0;
    const comments =
      data.commentsSummary?.aggregatedTotalComments ??
      data.commentsSummary?.count ??
      0;
    return { likes: Number(likes) || 0, comments: Number(comments) || 0 };
  }

  /** Syncs metrics for a single post document (mutates + saves it). */
  static async syncPost(post) {
    if (!post.linkedinPostId) {
      post.metrics = { available: false, reason: 'unsupported', lastSyncedAt: new Date(), likes: 0, comments: 0, shares: 0 };
      await post.save();
      return post.metrics;
    }
    try {
      const accessToken = await LinkedInService.refreshAccessToken(post.linkedinUserId);
      const { likes, comments } = await AnalyticsService.fetchSocialActionCounts(post.linkedinPostId, accessToken);
      post.metrics = {
        likes,
        comments,
        shares: 0, // not available via socialActions; kept for forward-compat
        available: true,
        reason: 'ok',
        lastSyncedAt: new Date(),
      };
    } catch (err) {
      const reason = classifyError(err);
      console.warn(`[Analytics] Metrics sync failed for post ${post._id} (${reason}): ${err.message}`);
      post.metrics = {
        ...(post.metrics?.toObject ? post.metrics.toObject() : post.metrics || {}),
        available: false,
        reason,
        lastSyncedAt: new Date(),
      };
    }
    await post.save();
    return post.metrics;
  }

  /** Syncs all of a user's recent published posts. Returns { synced, available }. */
  static async syncUserPosts(linkedinUserId) {
    const cutoff = new Date(Date.now() - SYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const posts = await Post.find({
      linkedinUserId,
      status: 'PUBLISHED',
      linkedinPostId: { $nin: [null, ''] },
      updatedAt: { $gte: cutoff },
    });

    // Bail early (and cheaply) if this user has no LinkedIn token at all.
    const token = await Token.findOne({ linkedinUserId });
    if (!token) return { synced: 0, available: false, reason: 'no_scope' };

    let available = 0;
    let lastReason = 'ok';
    for (const post of posts) {
      const m = await AnalyticsService.syncPost(post);
      if (m.available) available += 1;
      else lastReason = m.reason || lastReason;
    }
    return {
      synced: posts.length,
      available: available > 0,
      reason: available > 0 ? 'ok' : lastReason,
    };
  }

  /** Background sweep across all users (called by the scheduler). */
  static async syncAllDuePosts() {
    const cutoff = new Date(Date.now() - SYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const posts = await Post.find({
      status: 'PUBLISHED',
      linkedinPostId: { $nin: [null, ''] },
      updatedAt: { $gte: cutoff },
    });
    if (posts.length === 0) return;
    console.log(`[Analytics] Background sync of ${posts.length} published post(s).`);
    for (const post of posts) {
      try {
        await AnalyticsService.syncPost(post);
      } catch (err) {
        console.warn(`[Analytics] Background sync error for ${post._id}: ${err.message}`);
      }
    }
  }

  /**
   * F2 — best time to post. Aggregates a user's engaged posts by weekday/hour
   * (using publish time) when enough data exists; otherwise returns the static
   * heuristic so the UI always has a useful suggestion.
   */
  static async getBestTimes(linkedinUserId) {
    const posts = await Post.find({
      linkedinUserId,
      status: 'PUBLISHED',
      'metrics.available': true,
    }).lean();

    const engaged = posts.filter((p) => (p.metrics?.likes || 0) + (p.metrics?.comments || 0) > 0);
    if (engaged.length < MIN_DATA_POINTS) return HEURISTIC_BEST_TIMES;

    // Sum engagement per (weekday, hour) bucket.
    const buckets = new Map();
    for (const p of engaged) {
      const when = new Date(p.updatedAt || p.createdAt);
      const key = `${when.getDay()}-${when.getHours()}`;
      const score = (p.metrics.likes || 0) + (p.metrics.comments || 0);
      buckets.set(key, (buckets.get(key) || 0) + score);
    }

    const slots = [...buckets.entries()]
      .map(([key, score]) => {
        const [day, hour] = key.split('-').map(Number);
        return { day, hour, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    const top = slots[0];
    const hr = top.hour % 12 === 0 ? 12 : top.hour % 12;
    const ampm = top.hour < 12 ? 'AM' : 'PM';
    return {
      source: 'data',
      suggestion: `${DAY_NAMES[top.day]} around ${hr}:00 ${ampm} (your best-performing slot so far).`,
      slots,
    };
  }
}

module.exports = { AnalyticsService };
