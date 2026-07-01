const mongoose = require('mongoose');
const { Schema } = mongoose;

/**
 * A saved topic idea (F9 — the "idea bank"). The user accumulates a backlog of
 * things they want to post about; autopilot draws from this bank (preferring
 * higher priority, oldest first) BEFORE falling back to trending topics. An idea
 * may belong to a Series for themed, day-scheduled rotation.
 */
const IdeaSchema = new Schema(
  {
    linkedinUserId: { type: String, required: true, index: true },

    // The topic line fed to the generator.
    title: { type: String, required: true, trim: true, maxlength: 500 },
    // Optional extra context/angle; passed to the writer as a brief so the draft
    // is grounded in what the user actually meant.
    notes: { type: String, default: '', maxlength: 2000 },

    // Optional grouping under a recurring series.
    series: { type: Schema.Types.ObjectId, ref: 'Series', default: null, index: true },

    // active → eligible for autopilot · used → already consumed by a run ·
    // archived → kept for reference but never picked.
    status: {
      type: String,
      enum: ['active', 'used', 'archived'],
      default: 'active',
      index: true,
    },

    // Higher is picked sooner (ties broken by oldest createdAt).
    priority: { type: Number, default: 0 },
    // Optional preferred post type (overrides the autopilot default when set).
    postType: { type: String, default: null },

    // How the idea entered the bank: hand-added or imported from a trending topic.
    origin: { type: String, enum: ['user', 'trending'], default: 'user' },

    // Consumption bookkeeping.
    usedCount: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: null },
    lastPost: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
  },
  { timestamps: true }
);

const Idea = mongoose.model('Idea', IdeaSchema);

module.exports = { Idea };
