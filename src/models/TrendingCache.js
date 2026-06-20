const mongoose = require('mongoose');
const { Schema } = mongoose;

// ---------------------------------------------------------------------------
// Singleton cache of AI-researched trending topics. Persisted (not in-memory)
// so the 24h "fetch once per day" window survives server reboots — a restart
// inside the window serves the stored topics instead of re-spending API credit.
// ---------------------------------------------------------------------------
const TrendingCacheSchema = new Schema(
  {
    key: { type: String, default: 'singleton', unique: true, index: true },
    topics: {
      type: [{ title: { type: String }, angle: { type: String, default: '' } }],
      default: [],
    },
    fetchedAt: { type: Date },
    // True when `topics` is the curated evergreen fallback (a real fetch failed),
    // so the UI can tell "today's researched topics" apart from the fallback.
    isFallback: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const TrendingCache = mongoose.model('TrendingCache', TrendingCacheSchema);

module.exports = { TrendingCache };
