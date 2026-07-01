const { IdeasService } = require('../services/ideas.service');
const {
  seriesCreateSchema,
  seriesUpdateSchema,
  ideaCreateSchema,
  ideaUpdateSchema,
} = require('../validations/zodSchemas');
const { ZodError } = require('zod');

function getLinkedInUserId(req) {
  const id = req.linkedinUserId;
  if (!id) throw new Error('[Ideas] linkedinUserId missing — requireLinkedIn middleware must precede this handler.');
  return id;
}

function handleError(res, error, context) {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validation failed.',
      errors: error.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
    });
    return;
  }
  if (error && error.code === 'NOT_FOUND') {
    res.status(404).json({ success: false, message: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`[Ideas Controller] ${context} failed: ${message}`);
  res.status(500).json({ success: false, message: `${context} failed.`, error: message });
}

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------
const listSeries = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const data = await IdeasService.listSeries(linkedinUserId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleError(res, error, 'listSeries');
  }
};

const createSeries = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = seriesCreateSchema.parse(req.body);
    const series = await IdeasService.createSeries(linkedinUserId, parsed);
    res.status(201).json({ success: true, message: 'Series created.', data: series.toObject() });
  } catch (error) {
    handleError(res, error, 'createSeries');
  }
};

const updateSeries = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = seriesUpdateSchema.parse(req.body);
    const series = await IdeasService.updateSeries(linkedinUserId, String(req.params.seriesId), parsed);
    res.status(200).json({ success: true, message: 'Series updated.', data: series.toObject() });
  } catch (error) {
    handleError(res, error, 'updateSeries');
  }
};

const deleteSeries = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    await IdeasService.deleteSeries(linkedinUserId, String(req.params.seriesId));
    res.status(200).json({ success: true, message: 'Series deleted.' });
  } catch (error) {
    handleError(res, error, 'deleteSeries');
  }
};

// ---------------------------------------------------------------------------
// Ideas
// ---------------------------------------------------------------------------
const listIdeas = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const data = await IdeasService.listIdeas(linkedinUserId, {
      status: req.query.status,
      series: req.query.series,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleError(res, error, 'listIdeas');
  }
};

const createIdea = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = ideaCreateSchema.parse(req.body);
    const idea = await IdeasService.createIdea(linkedinUserId, parsed);
    res.status(201).json({ success: true, message: 'Idea added.', data: idea.toObject() });
  } catch (error) {
    handleError(res, error, 'createIdea');
  }
};

const updateIdea = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = ideaUpdateSchema.parse(req.body);
    const idea = await IdeasService.updateIdea(linkedinUserId, String(req.params.ideaId), parsed);
    res.status(200).json({ success: true, message: 'Idea updated.', data: idea.toObject() });
  } catch (error) {
    handleError(res, error, 'updateIdea');
  }
};

const deleteIdea = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    await IdeasService.deleteIdea(linkedinUserId, String(req.params.ideaId));
    res.status(200).json({ success: true, message: 'Idea deleted.' });
  } catch (error) {
    handleError(res, error, 'deleteIdea');
  }
};

module.exports = {
  listSeries,
  createSeries,
  updateSeries,
  deleteSeries,
  listIdeas,
  createIdea,
  updateIdea,
  deleteIdea,
};
