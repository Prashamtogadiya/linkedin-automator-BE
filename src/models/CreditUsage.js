const mongoose = require('mongoose');
const { Schema } = mongoose;

// ---------------------------------------------------------------------------
// Singleton ledger that tracks total Anthropic spend across the ONE shared API
// key used by the whole app. Every Anthropic call folds its token usage in via
// $inc (atomic, race-safe). `startingCreditUsd` is the amount loaded onto the
// key (set by any logged-in user, or seeded from ANTHROPIC_CREDIT_USD) so we
// can show "remaining = starting - spent".
// ---------------------------------------------------------------------------
const CreditUsageSchema = new Schema(
  {
    key: { type: String, default: 'singleton', unique: true, index: true },

    // Prepaid credit loaded onto the key. 0 = unknown (remaining hidden).
    startingCreditUsd: { type: Number, default: 0 },

    // Running totals.
    totalSpentUsd: { type: Number, default: 0 },
    totalInputTokens: { type: Number, default: 0 },
    totalOutputTokens: { type: Number, default: 0 },
    totalCacheWriteTokens: { type: Number, default: 0 },
    totalCacheReadTokens: { type: Number, default: 0 },
    totalCalls: { type: Number, default: 0 },
    totalPosts: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const CreditUsage = mongoose.model('CreditUsage', CreditUsageSchema);

module.exports = { CreditUsage };
