const mongoose = require('mongoose');
const { Schema } = mongoose;

/**
 * Per-user autopilot configuration. The scheduler ticks every minute and, when a
 * config is due (matching local day + time, once per local day), auto-generates a
 * draft from a trending topic. Depending on `mode` the draft either waits for
 * approval (the approval queue) or is published immediately.
 */
const AutopilotSchema = new Schema(
  {
    linkedinUserId: { type: String, required: true, unique: true, index: true },

    enabled: { type: Boolean, default: false },

    // Local schedule. daysOfWeek: 0=Sun … 6=Sat. tzOffset = JS getTimezoneOffset()
    // (minutes; local = UTC - tzOffset), so timing matches the user's wall clock.
    daysOfWeek: { type: [Number], default: [1, 3, 5] }, // Mon/Wed/Fri
    hour: { type: Number, default: 9, min: 0, max: 23 },
    minute: { type: Number, default: 0, min: 0, max: 59 },
    tzOffset: { type: Number, default: 0 },

    // approval → leave as DRAFT for review · auto_publish → publish immediately.
    mode: { type: String, enum: ['approval', 'auto_publish'], default: 'approval' },

    provider: { type: String, enum: ['claude', 'free'], default: 'free' },
    postType: { type: String, default: 'Insight' },
    generateImage: { type: Boolean, default: false },
    colorTheme: { type: String, default: 'dark_tech' },
    gradientPreset: { type: String, default: 'indigo' },
    meshLayout: { type: String, default: 'corners' },
    fontStyle: { type: String, default: 'classic' },
    brandHandle: { type: String, default: null },

    // Output format. 'text' → a normal text post (optionally with a cover image).
    // 'carousel' → a multi-slide LinkedIn document; the fields below shape it.
    postFormat: { type: String, enum: ['text', 'carousel'], default: 'text' },
    slideStyle: { type: String, enum: ['text', 'image'], default: 'text' },
    slideCount: { type: Number, default: 6, min: 3, max: 10 },
    captionLength: { type: String, enum: ['short', 'standard', 'detailed'], default: 'short' },
    brandHandleType: { type: String, enum: ['account', 'topic'], default: 'account' },

    // Guards against double-firing within the same local day. Format: "YYYY-M-D".
    lastRunKey: { type: String, default: null },
    lastRunAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true }
);

const Autopilot = mongoose.model('Autopilot', AutopilotSchema);

module.exports = { Autopilot };
