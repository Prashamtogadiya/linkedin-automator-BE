const mongoose = require('mongoose');
const { Schema } = mongoose;

const PostSchema = new Schema(
  {
    linkedinUserId: {
      type: String,
      required: true,
      index: true,
    },
    topic: {
      type: String,
      required: true,
    },
    mode: {
      type: String,
      enum: ['quick', 'detailed', 'cron'],
      default: 'quick',
    },
    postType: {
      type: String,
    },
    brief: {
      type: String,
    },
    rawResearch: {
      type: String,
    },
    content: {
      type: String,
    },
    hashtags: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED'],
      default: 'DRAFT',
    },
    scheduledAt: {
      type: Date,
    },
    linkedinPostId: {
      type: String,
    },
    errorMessage: {
      type: String,
    },
    imageGoogleDriveId: { type: String, default: null },
    imageGoogleDriveUrl: { type: String, default: null },
    imagePrompt: { type: String, default: null },
    includeImage: { type: Boolean, default: false },
    colorTheme: { type: String, default: 'dark_tech' },
    brandHandle: { type: String, default: null },
    linkedinImageUrn: { type: String, default: null },

    // Anthropic spend attributed to this post (sum of all LLM calls that built it).
    aiCostUsd: { type: Number, default: 0 },
    aiInputTokens: { type: Number, default: 0 },
    aiOutputTokens: { type: Number, default: 0 },
  },
  {
    timestamps: true,
  }
);

const Post = mongoose.model('Post', PostSchema);

module.exports = { Post };
