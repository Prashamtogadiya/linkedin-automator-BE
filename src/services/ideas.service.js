const mongoose = require('mongoose');
const { Idea } = require('../models/Idea');
const { Series } = require('../models/Series');

/** Throws a 404-ish error when a document isn't found / not owned by the user. */
function notFound(what) {
  const err = new Error(`${what} not found.`);
  err.code = 'NOT_FOUND';
  return err;
}

function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(String(id));
}

/**
 * Idea bank + recurring series (F9). All reads/writes are scoped by
 * linkedinUserId so one user can never touch another's backlog.
 */
class IdeasService {
  // -------------------------------------------------------------------------
  // Series CRUD
  // -------------------------------------------------------------------------
  static async listSeries(linkedinUserId) {
    return Series.find({ linkedinUserId }).sort({ createdAt: -1 }).lean();
  }

  static async createSeries(linkedinUserId, data) {
    return Series.create({ linkedinUserId, ...data });
  }

  static async updateSeries(linkedinUserId, seriesId, updates) {
    if (!isValidId(seriesId)) throw notFound('Series');
    const allowed = ['name', 'description', 'active', 'daysOfWeek', 'color'];
    const set = {};
    for (const k of allowed) if (updates[k] !== undefined) set[k] = updates[k];
    const series = await Series.findOneAndUpdate(
      { _id: seriesId, linkedinUserId },
      { $set: set },
      { new: true }
    );
    if (!series) throw notFound('Series');
    return series;
  }

  static async deleteSeries(linkedinUserId, seriesId) {
    if (!isValidId(seriesId)) throw notFound('Series');
    const series = await Series.findOneAndDelete({ _id: seriesId, linkedinUserId });
    if (!series) throw notFound('Series');
    // Detach ideas from the removed series rather than deleting them — the user's
    // backlog is preserved, the ideas just become unassigned.
    await Idea.updateMany({ linkedinUserId, series: seriesId }, { $set: { series: null } });
    return series;
  }

  // -------------------------------------------------------------------------
  // Idea CRUD
  // -------------------------------------------------------------------------
  /** Ideas for a user, optionally filtered by status or series. Newest first. */
  static async listIdeas(linkedinUserId, { status, series } = {}) {
    const filter = { linkedinUserId };
    if (status) filter.status = status;
    if (series) filter.series = isValidId(series) ? series : null;
    return Idea.find(filter).sort({ priority: -1, createdAt: -1 }).lean();
  }

  static async createIdea(linkedinUserId, data) {
    // Guard against tagging an idea to another user's (or a missing) series.
    if (data.series) {
      if (!isValidId(data.series)) throw notFound('Series');
      const owns = await Series.exists({ _id: data.series, linkedinUserId });
      if (!owns) throw notFound('Series');
    }
    return Idea.create({ linkedinUserId, ...data });
  }

  static async updateIdea(linkedinUserId, ideaId, updates) {
    if (!isValidId(ideaId)) throw notFound('Idea');
    const allowed = ['title', 'notes', 'series', 'status', 'priority', 'postType'];
    const set = {};
    for (const k of allowed) if (updates[k] !== undefined) set[k] = updates[k];
    if (set.series) {
      if (!isValidId(set.series)) throw notFound('Series');
      const owns = await Series.exists({ _id: set.series, linkedinUserId });
      if (!owns) throw notFound('Series');
    }
    const idea = await Idea.findOneAndUpdate(
      { _id: ideaId, linkedinUserId },
      { $set: set },
      { new: true }
    );
    if (!idea) throw notFound('Idea');
    return idea;
  }

  static async deleteIdea(linkedinUserId, ideaId) {
    if (!isValidId(ideaId)) throw notFound('Idea');
    const idea = await Idea.findOneAndDelete({ _id: ideaId, linkedinUserId });
    if (!idea) throw notFound('Idea');
    return idea;
  }

  // -------------------------------------------------------------------------
  // Autopilot integration
  // -------------------------------------------------------------------------
  /**
   * Picks the next idea for an autopilot run, or null if the bank is empty.
   * Preference order:
   *   1. An active idea from a series scheduled for `localDay` (its "due" day).
   *   2. Any active idea in the bank.
   * Within each tier: highest priority, then oldest (FIFO backlog).
   */
  static async pickNextIdea(linkedinUserId, localDay) {
    const sort = { priority: -1, createdAt: 1 };

    if (typeof localDay === 'number') {
      const dueSeries = await Series.find({
        linkedinUserId,
        active: true,
        daysOfWeek: localDay,
      })
        .select('_id')
        .lean();
      if (dueSeries.length) {
        const ids = dueSeries.map((s) => s._id);
        const dueIdea = await Idea.findOne({
          linkedinUserId,
          status: 'active',
          series: { $in: ids },
        }).sort(sort);
        if (dueIdea) return dueIdea;
      }
    }

    return Idea.findOne({ linkedinUserId, status: 'active' }).sort(sort);
  }

  /** Marks an idea consumed by an autopilot run (best-effort — never throws). */
  static async markUsed(ideaId, postId = null) {
    try {
      await Idea.updateOne(
        { _id: ideaId },
        {
          $set: { status: 'used', lastUsedAt: new Date(), lastPost: postId },
          $inc: { usedCount: 1 },
        }
      );
    } catch (err) {
      console.error(`[Ideas] Failed to mark idea ${ideaId} used: ${err instanceof Error ? err.message : err}`);
    }
  }
}

module.exports = { IdeasService };
