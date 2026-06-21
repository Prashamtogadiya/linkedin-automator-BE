const { Autopilot } = require('../models/Autopilot');
const { Post } = require('../models/Post');
const { AgentService } = require('./agent.service');

/** Local "YYYY-M-D" key for a config's timezone. */
function localKey(date, tzOffset) {
  const local = new Date(date.getTime() - tzOffset * 60000);
  return `${local.getUTCFullYear()}-${local.getUTCMonth()}-${local.getUTCDate()}`;
}

/** Returns { day, hour, minute } in the config's local wall clock. */
function localParts(date, tzOffset) {
  const local = new Date(date.getTime() - tzOffset * 60000);
  return { day: local.getUTCDay(), hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

class AutopilotService {
  static async getConfig(linkedinUserId) {
    let cfg = await Autopilot.findOne({ linkedinUserId });
    if (!cfg) cfg = await Autopilot.create({ linkedinUserId });
    return cfg;
  }

  static async saveConfig(linkedinUserId, updates) {
    const allowed = [
      'enabled',
      'daysOfWeek',
      'hour',
      'minute',
      'tzOffset',
      'mode',
      'provider',
      'postType',
      'generateImage',
      'colorTheme',
      'brandHandle',
    ];
    const set = {};
    for (const k of allowed) if (updates[k] !== undefined) set[k] = updates[k];

    return Autopilot.findOneAndUpdate(
      { linkedinUserId },
      { $set: set },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }

  /** Posts awaiting approval: autopilot-generated drafts, newest first. */
  static async getPending(linkedinUserId) {
    return Post.find({ linkedinUserId, source: 'autopilot', status: 'DRAFT' })
      .sort({ createdAt: -1 })
      .lean();
  }

  /**
   * Picks a trending topic the user hasn't posted about recently.
   * Falls back to the first trending topic, then a generic prompt.
   */
  static async pickTopic(linkedinUserId) {
    const { topics } = await AgentService.getTrendingTopics();
    // Recency-ordered list of this user's past topics (index 0 = most recent).
    const recent = await Post.find({ linkedinUserId })
      .sort({ createdAt: -1 })
      .limit(60)
      .select('topic')
      .lean();
    const usedList = recent.map((p) => (p.topic || '').toLowerCase().trim()).filter(Boolean);

    const norm = (s) => String(s || '').toLowerCase().trim();
    // A title counts as "used" on exact match OR clear substring overlap, so we
    // don't re-post a near-duplicate phrasing of a recent topic.
    const isUsed = (title) => {
      const t = norm(title);
      if (!t) return true;
      return usedList.some((u) => u === t || (u.length > 8 && t.length > 8 && (u.includes(t) || t.includes(u))));
    };

    // Prefer the first trending topic the user hasn't covered recently.
    const fresh = (topics || []).find((t) => t.title && !isUsed(t.title));
    if (fresh) return fresh.title;

    // Every trending topic was used recently → rotate to the one used LONGEST ago
    // (highest recency index) instead of repeating the most recent one.
    if (topics && topics.length) {
      let best = null;
      let bestRank = -1;
      for (const t of topics) {
        if (!t.title) continue;
        const idx = usedList.indexOf(norm(t.title)); // 0 = most recent, -1 = unseen
        const rank = idx === -1 ? Infinity : idx;
        if (rank > bestRank) {
          bestRank = rank;
          best = t.title;
        }
      }
      if (best) return best;
    }
    return 'A practical engineering lesson from this week';
  }

  /** Generates one autopilot post for a due config, honoring its mode. */
  static async runOne(cfg) {
    const topic = await AutopilotService.pickTopic(cfg.linkedinUserId);

    const post = await AgentService.generateDraft({
      linkedinUserId: cfg.linkedinUserId,
      mode: 'quick',
      topic,
      postType: cfg.postType || 'Insight',
      generateImage: cfg.generateImage,
      colorTheme: cfg.colorTheme,
      brandHandle: cfg.brandHandle,
      provider: cfg.provider,
      source: 'autopilot',
    });

    if (cfg.mode === 'auto_publish') {
      try {
        await AgentService.publishPost(String(post._id), cfg.linkedinUserId);
      } catch (err) {
        // publishPost already marks FAILED + logs; surface on the config too.
        cfg.lastError = err instanceof Error ? err.message : 'Publish failed.';
      }
    }
    return post;
  }

  /**
   * Scheduler entry point. Finds enabled configs whose local day+time matches now
   * (once per local day) and runs them. Never throws — logs and continues.
   */
  static async runDue() {
    const now = new Date();
    const configs = await Autopilot.find({ enabled: true });
    if (configs.length === 0) return;

    for (const cfg of configs) {
      try {
        const tz = cfg.tzOffset || 0;
        const { day, hour, minute } = localParts(now, tz);
        const key = localKey(now, tz);

        const dayMatch = (cfg.daysOfWeek || []).includes(day);
        const timeMatch = hour === cfg.hour && minute === cfg.minute;
        const alreadyRan = cfg.lastRunKey === key;

        if (!dayMatch || !timeMatch || alreadyRan) continue;

        // Claim the slot first so a slow generation can't double-fire next tick.
        cfg.lastRunKey = key;
        cfg.lastRunAt = now;
        cfg.lastError = null;
        await cfg.save();

        console.log(`[Autopilot] Firing for user ${cfg.linkedinUserId} (mode: ${cfg.mode}).`);
        await AutopilotService.runOne(cfg);
        await cfg.save(); // persist any lastError set during runOne
        console.log(`[Autopilot] Done for user ${cfg.linkedinUserId}.`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown autopilot error';
        console.error(`[Autopilot] Run failed for ${cfg.linkedinUserId}: ${message}`);
        try {
          cfg.lastError = message;
          await cfg.save();
        } catch {
          /* ignore secondary save error */
        }
      }
    }
  }
}

module.exports = { AutopilotService };
