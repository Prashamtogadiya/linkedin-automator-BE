const mongoose = require('mongoose');
const { Schema } = mongoose;

/**
 * A recurring content series (F9) — a named theme the user posts under, e.g.
 * "Postgres tips". Ideas (topic-bank items) can be tagged to a series; the
 * autopilot picker prefers ideas from a series whose `daysOfWeek` matches the
 * current local weekday, so a series effectively gets "its own schedule" without
 * a separate scheduler (it rides the existing per-minute autopilot tick).
 */
const SeriesSchema = new Schema(
  {
    linkedinUserId: { type: String, required: true, index: true },

    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },

    // When true the series' ideas are eligible for autopilot picking.
    active: { type: Boolean, default: true },

    // Local weekdays (0=Sun … 6=Sat) on which this series' ideas are PREFERRED by
    // the autopilot picker. Empty = no day preference (eligible any day).
    daysOfWeek: { type: [Number], default: [] },

    // Optional UI accent (a palette key resolved on the frontend). Purely cosmetic.
    color: { type: String, default: null },
  },
  { timestamps: true }
);

const Series = mongoose.model('Series', SeriesSchema);

module.exports = { Series };
