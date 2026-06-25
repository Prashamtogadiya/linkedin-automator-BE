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
    // Who created the post: manual UI, the autopilot scheduler, or external cron.
    // Autopilot drafts (source='autopilot', status='DRAFT') form the approval queue.
    source: {
      type: String,
      enum: ['manual', 'autopilot', 'cron'],
      default: 'manual',
      index: true,
    },
    postType: {
      type: String,
    },
    // 'text' = normal post · 'carousel' = multi-slide PDF document post.
    postFormat: {
      type: String,
      enum: ['text', 'carousel'],
      default: 'text',
    },
    // Carousel slides (only when postFormat='carousel').
    // slideStyle 'text' → pdfkit renders title/body. 'image' → each slide is an
    // AI-generated image (imageFileId on Drive) embedded full-page in the PDF.
    slideStyle: {
      type: String,
      enum: ['text', 'image'],
      default: 'text',
    },
    slides: {
      type: [
        new Schema(
          {
            title: String,
            body: String,
            imageFileId: { type: String, default: null },
            imageUrl: { type: String, default: null },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    linkedinDocumentUrn: { type: String, default: null },
    documentTitle: { type: String, default: null },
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
    // Chosen gradient preset (only meaningful for the gradient_mesh/gradient_geo themes).
    gradientPreset: { type: String, default: 'indigo' },
    // Blob placement for the gradient_aurora (Mesh Gradient) theme: corners/bloom/band/mesh.
    meshLayout: { type: String, default: 'corners' },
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
