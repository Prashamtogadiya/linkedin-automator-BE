const { AgentService } = require('../services/agent.service');
const { AutopilotService } = require('../services/autopilot.service');
const { AnalyticsService } = require('../services/analytics.service');
const { enqueue, getJob } = require('../services/jobQueue.service');
const { Post } = require('../models/Post');
const { uploadImage, downloadImage } = require('../services/googleDrive.service');
const {
  generateSchema,
  publishSchema,
  scheduleSchema,
  rescheduleSchema,
  updatePostSchema,
  cronTriggerSchema,
  aiHooksSchema,
  aiTransformSchema,
  autopilotSchema,
  carouselGenerateSchema,
  carouselPublishSchema,
  carouselScheduleSchema,
  manualCreateSchema,
} = require('../validations/zodSchemas');
const { ZodError } = require('zod');

function getLinkedInUserId(req) {
  const id = req.linkedinUserId;
  if (!id) throw new Error('[Agent] linkedinUserId missing — requireLinkedIn middleware must precede this handler.');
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
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`[Agent Controller] ${context} failed: ${message}`);
  res.status(500).json({ success: false, message: `${context} failed.`, error: message });
}

function futureDate(res, raw) {
  const date = new Date(raw);
  if (isNaN(date.getTime())) {
    res.status(400).json({ success: false, message: 'Invalid scheduledAt date.' });
    return null;
  }
  if (date <= new Date()) {
    res.status(400).json({ success: false, message: 'scheduledAt must be in the future.' });
    return null;
  }
  return date;
}

/** GET /api/agent/trending — AI-researched trending SWE topics (cached 24h, shared). */
const getTrending = async (req, res) => {
  try {
    const { topics, source, fetchedAt } = await AgentService.getTrendingTopics();
    res.status(200).json({ success: true, data: topics, source, fetchedAt });
  } catch (error) {
    handleError(res, error, 'getTrending');
  }
};

/**
 * POST /api/agent/generate — F6: enqueue the generation pipeline and return
 * 202 + { jobId } immediately (no held connection). Poll GET /agent/jobs/:id.
 */
const generate = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = generateSchema.parse(req.body);

    const jobId = await enqueue('generateDraft', {
      linkedinUserId,
      mode: parsed.mode,
      topic: parsed.topic,
      postType: parsed.postType,
      brief: parsed.brief,
      generateImage: parsed.generateImage ?? false,
      colorTheme: parsed.colorTheme ?? 'dark_tech',
      gradientPreset: parsed.gradientPreset ?? 'indigo',
      fontStyle: parsed.fontStyle ?? 'classic',
      brandHandle: parsed.brandHandle ?? null,
      provider: parsed.provider,
    });

    res.status(202).json({ success: true, message: 'Generation queued.', data: { jobId } });
  } catch (error) {
    handleError(res, error, 'generate');
  }
};

/** GET /api/agent/jobs/:id — F6: poll a background job's status/result. */
const getJobStatus = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const job = await getJob(String(req.params.id));
    if (!job) {
      res.status(404).json({ success: false, message: 'Job not found or expired.' });
      return;
    }
    // Jobs carry their owner; never let one user read another's job result.
    if (job.owner && job.owner !== linkedinUserId) {
      res.status(404).json({ success: false, message: 'Job not found.' });
      return;
    }
    res.status(200).json({
      success: true,
      data: {
        jobId: job.id,
        status: job.status,
        progress: job.progress,
        progressLabel: job.progressLabel,
        result: job.result,
        error: job.error,
      },
    });
  } catch (error) {
    handleError(res, error, 'getJobStatus');
  }
};

/** POST /api/agent/manual — create a DRAFT from hand-written content (Prompt Studio, no AI). */
const createManual = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = manualCreateSchema.parse(req.body);
    const post = await AgentService.createManualPost({ linkedinUserId, ...parsed });
    res.status(201).json({ success: true, message: 'Draft created.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'createManual');
  }
};

/** POST /api/agent/:postId/publish — publish a draft now (optionally with edited content). */
const publish = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = publishSchema.parse(req.body);
    const post = await AgentService.publishPost(
      String(req.params.postId),
      linkedinUserId,
      parsed.content,
      parsed.includeImage
    );
    res.status(200).json({ success: true, message: 'Post published.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'publish');
  }
};

// In-memory cache so repeat loads of the same image don't re-hit the Drive API.
// fileId → { buffer, mimeType }. Bounded to avoid unbounded growth.
const imageCache = new Map();
const IMAGE_CACHE_MAX = 200;

/**
 * GET /api/agent/image/:fileId — public image proxy.
 * Streams a Drive image via the authenticated API (not the rate-limited lh3
 * hotlink) with long-lived cache headers so browsers/CDN serve repeats.
 */
const serveImage = async (req, res) => {
  try {
    const fileId = String(req.params.fileId);

    let entry = imageCache.get(fileId);
    if (!entry) {
      entry = await downloadImage(fileId);
      if (imageCache.size >= IMAGE_CACHE_MAX) {
        imageCache.delete(imageCache.keys().next().value); // evict oldest
      }
      imageCache.set(fileId, entry);
    }

    // Client may have navigated away / canceled the <img> request while we were
    // fetching from Drive — don't try to write to a dead socket.
    if (req.aborted || res.writableEnded) return;

    // Drive file IDs are immutable + content never changes → cache hard.
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('Content-Type', entry.mimeType);
    res.send(entry.buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    // A client abort (browser canceled the image load — preview re-render, nav
    // away) is NOT a server error: don't log it, and don't write to a gone
    // socket. Recognise the common abort signatures.
    const aborted =
      req.aborted ||
      res.writableEnded ||
      /aborted|ECONNABORTED|ECONNRESET|request to .* aborted/i.test(message) ||
      error?.code === 'ABORT_ERR' ||
      error?.name === 'AbortError';
    if (aborted) return;

    console.error(`[Agent Controller] serveImage failed: ${message}`);
    if (!res.headersSent) res.status(404).json({ success: false, message: 'Image not found.' });
  }
};

/** POST /api/agent/:postId/regenerate-image — re-run stages 6+7, replace stored image. */
const regenerateImage = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const post = await Post.findOne({ _id: String(req.params.postId), linkedinUserId });
    if (!post) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    if (!post.content) {
      res.status(400).json({ success: false, message: 'Post has no content to generate an image for.' });
      return;
    }

    const firstParagraph = post.content.slice(0, 1400);
    const colorTheme = req.body?.colorTheme || post.colorTheme || 'dark_tech';
    const gradientPreset = req.body?.gradientPreset || post.gradientPreset || 'indigo';
    const fontStyle = req.body?.fontStyle || post.fontStyle || 'classic';
    const brandHandle = req.body?.brandHandle !== undefined ? req.body.brandHandle : (post.brandHandle || null);
    const provider = req.body?.provider;
    const { imagePrompt, buffer, ext, mimeType, costUsd = 0, inputTokens = 0, outputTokens = 0 } =
      await AgentService.generatePostImage(post.topic, firstParagraph, colorTheme, brandHandle, provider, gradientPreset, fontStyle);
    const { fileId, viewUrl } = await uploadImage(buffer, `post-${post._id}-${Date.now()}.${ext}`, mimeType);

    post.imageGoogleDriveId = fileId;
    post.imageGoogleDriveUrl = viewUrl;
    post.imagePrompt = imagePrompt;
    post.includeImage = true;
    post.colorTheme = colorTheme;
    post.gradientPreset = gradientPreset;
    post.fontStyle = fontStyle;
    post.brandHandle = brandHandle;
    post.aiCostUsd = (post.aiCostUsd || 0) + costUsd;
    post.aiInputTokens = (post.aiInputTokens || 0) + inputTokens;
    post.aiOutputTokens = (post.aiOutputTokens || 0) + outputTokens;
    await post.save();

    res.status(200).json({
      success: true,
      message: 'Image regenerated.',
      data: { imageGoogleDriveId: fileId, imageGoogleDriveUrl: viewUrl, imagePrompt, colorTheme, gradientPreset, fontStyle, brandHandle },
    });
  } catch (error) {
    handleError(res, error, 'regenerateImage');
  }
};

/** POST /api/agent/:postId/image-variants — F6: enqueue N candidate covers (F7), return 202 + jobId. */
const imageVariants = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const jobId = await enqueue('imageVariants', {
      linkedinUserId,
      postId: String(req.params.postId),
      opts: {
        count: req.body?.count,
        themes: Array.isArray(req.body?.themes) ? req.body.themes : undefined,
        colorTheme: req.body?.colorTheme,
        gradientPreset: req.body?.gradientPreset,
        fontStyle: req.body?.fontStyle,
        brandHandle: req.body?.brandHandle,
        provider: req.body?.provider,
      },
    });
    res.status(202).json({ success: true, message: 'Image variants queued.', data: { jobId } });
  } catch (error) {
    handleError(res, error, 'imageVariants');
  }
};

/** POST /api/agent/:postId/set-image — commit a chosen image variant (F7). */
const setImage = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const fileId = req.body?.fileId;
    if (!fileId || typeof fileId !== 'string') {
      res.status(400).json({ success: false, message: 'fileId is required.' });
      return;
    }
    const data = await AgentService.setPostImage(
      String(req.params.postId),
      linkedinUserId,
      fileId,
      req.body?.viewUrl,
      req.body?.colorTheme,
      req.body?.gradientPreset
    );
    res.status(200).json({ success: true, message: 'Cover image set.', data });
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    handleError(res, error, 'setImage');
  }
};

/** POST /api/agent/:postId/upload-image — attach a user-uploaded image (multipart). */
const uploadPostImage = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ success: false, message: 'No image file provided (field "image").' });
      return;
    }

    const data = await AgentService.attachUploadedImage(
      String(req.params.postId),
      linkedinUserId,
      req.file.buffer,
      req.file.originalname
    );

    res.status(200).json({ success: true, message: 'Image uploaded.', data });
  } catch (error) {
    if (error instanceof Error && error.message === 'Post not found.') {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    // Bad image bytes are a client problem, not a 500.
    if (error instanceof Error && /unsupported|corrupt|image/i.test(error.message)) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    handleError(res, error, 'uploadPostImage');
  }
};

/** POST /api/agent/:postId/schedule — schedule a draft (optionally with edited content). */
const schedule = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = scheduleSchema.parse(req.body);
    const when = futureDate(res, parsed.scheduledAt);
    if (!when) return;

    const post = await AgentService.schedulePost(String(req.params.postId), linkedinUserId, when, parsed.content);
    res.status(200).json({ success: true, message: 'Post scheduled.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'schedule');
  }
};

/** PATCH /api/agent/:postId/reschedule — change a scheduled post's time. */
const reschedule = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = rescheduleSchema.parse(req.body);
    const when = futureDate(res, parsed.scheduledAt);
    if (!when) return;

    const post = await AgentService.reschedulePost(String(req.params.postId), linkedinUserId, when);
    res.status(200).json({ success: true, message: 'Post rescheduled.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'reschedule');
  }
};

/** PATCH /api/agent/:postId — edit content/topic of a draft or scheduled post. */
const updatePost = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = updatePostSchema.parse(req.body);
    const post = await AgentService.updatePost(String(req.params.postId), linkedinUserId, parsed);
    res.status(200).json({ success: true, message: 'Post updated.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'updatePost');
  }
};

/** DELETE /api/agent/:postId/cancel — cancel a scheduled post (back to draft). */
const cancelScheduledPost = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const post = await AgentService.cancelSchedule(String(req.params.postId), linkedinUserId);
    res.status(200).json({ success: true, message: 'Schedule cancelled.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'cancelScheduledPost');
  }
};

/** DELETE /api/agent/:postId — permanently delete a DRAFT or FAILED post. */
const deletePost = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    await AgentService.deletePost(String(req.params.postId), linkedinUserId);
    res.status(200).json({ success: true, message: 'Post deleted.' });
  } catch (error) {
    handleError(res, error, 'deletePost');
  }
};

/** GET /api/agent/history — current user's posts, optional ?status= filter. */
const getHistory = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const status = req.query.status;

    const filter = { linkedinUserId };
    if (status) filter.status = status;

    const posts = await Post.find(filter).sort({ createdAt: -1 }).lean();
    res.status(200).json({ success: true, data: posts });
  } catch (error) {
    handleError(res, error, 'getHistory');
  }
};

/** GET /api/agent/queue — current user's SCHEDULED posts, soonest first. */
const getQueue = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const posts = await Post.find({ linkedinUserId, status: 'SCHEDULED' })
      .sort({ scheduledAt: 1 })
      .lean();
    res.status(200).json({ success: true, data: posts });
  } catch (error) {
    handleError(res, error, 'getQueue');
  }
};

/** POST /api/agent/ai/hooks — generate scroll-stopping opening lines for a topic. */
const aiHooks = async (req, res) => {
  try {
    const parsed = aiHooksSchema.parse(req.body);
    const hooks = await AgentService.generateHooks(parsed);
    res.status(200).json({ success: true, data: hooks });
  } catch (error) {
    handleError(res, error, 'aiHooks');
  }
};

/** POST /api/agent/ai/transform — rewrite a snippet per a named action. */
const aiTransform = async (req, res) => {
  try {
    const parsed = aiTransformSchema.parse(req.body);
    const text = await AgentService.transformText(parsed);
    res.status(200).json({ success: true, data: { text } });
  } catch (error) {
    handleError(res, error, 'aiTransform');
  }
};

/** POST /api/agent/carousel/generate — F6: enqueue carousel generation, return 202 + jobId. */
const generateCarousel = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = carouselGenerateSchema.parse(req.body);
    const jobId = await enqueue('generateCarousel', { linkedinUserId, ...parsed });
    res.status(202).json({ success: true, message: 'Carousel generation queued.', data: { jobId } });
  } catch (error) {
    handleError(res, error, 'generateCarousel');
  }
};

/** POST /api/agent/:postId/publish-carousel — render slides to PDF and publish as a document. */
const publishCarousel = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = carouselPublishSchema.parse(req.body);
    const post = await AgentService.publishCarousel(
      String(req.params.postId),
      linkedinUserId,
      parsed.caption,
      parsed.slides
    );
    res.status(200).json({ success: true, message: 'Carousel published.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'publishCarousel');
  }
};

/**
 * POST /api/agent/:postId/carousel-pdf — render the carousel (with any unsaved
 * caption/slide edits from the editor) to a PDF and stream it back as a download.
 * Does NOT publish or persist — purely produces the same document LinkedIn would get.
 */
const downloadCarouselPdf = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = carouselPublishSchema.parse(req.body);
    const post = await Post.findOne({ _id: String(req.params.postId), linkedinUserId });
    if (!post) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    if (post.postFormat !== 'carousel') {
      res.status(400).json({ success: false, message: 'Post is not a carousel.' });
      return;
    }
    // Apply edits in memory only (no save) so the download matches the editor.
    AgentService.applyCarouselEdits(post, parsed.caption, parsed.slides);
    const pdf = await AgentService.renderCarouselToPdf(post);

    const safeName = String(post.documentTitle || post.topic || 'carousel')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'carousel';
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
    res.send(pdf);
  } catch (error) {
    handleError(res, error, 'downloadCarouselPdf');
  }
};

/** POST /api/agent/:postId/schedule-carousel — schedule a carousel draft for future publishing. */
const scheduleCarousel = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = carouselScheduleSchema.parse(req.body);
    const when = new Date(parsed.scheduledAt);
    if (when.getTime() <= Date.now()) throw new Error('scheduledAt must be in the future.');
    const post = await AgentService.scheduleCarousel(
      String(req.params.postId),
      linkedinUserId,
      when,
      parsed.caption,
      parsed.slides
    );
    res.status(200).json({ success: true, message: 'Carousel scheduled.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'scheduleCarousel');
  }
};

/**
 * POST /api/agent/analytics/sync — refresh engagement counts for the user's
 * recent published posts. Always 200; the payload's `available` flag tells the
 * UI whether LinkedIn actually returned data (graceful when scope is missing).
 */
const syncAnalytics = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const result = await AnalyticsService.syncUserPosts(linkedinUserId);
    res.status(200).json({ success: true, message: 'Analytics synced.', data: result });
  } catch (error) {
    handleError(res, error, 'syncAnalytics');
  }
};

/** GET /api/agent/best-times — F2 best-time-to-post suggestion (data or heuristic). */
const getBestTimes = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const data = await AnalyticsService.getBestTimes(linkedinUserId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    handleError(res, error, 'getBestTimes');
  }
};

/** GET /api/agent/autopilot — current user's autopilot config. */
const getAutopilot = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const cfg = await AutopilotService.getConfig(linkedinUserId);
    res.status(200).json({ success: true, data: cfg.toObject() });
  } catch (error) {
    handleError(res, error, 'getAutopilot');
  }
};

/** PUT /api/agent/autopilot — update autopilot config. */
const updateAutopilot = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = autopilotSchema.parse(req.body);
    const cfg = await AutopilotService.saveConfig(linkedinUserId, parsed);
    res.status(200).json({ success: true, message: 'Autopilot updated.', data: cfg.toObject() });
  } catch (error) {
    handleError(res, error, 'updateAutopilot');
  }
};

/** GET /api/agent/autopilot/pending — autopilot drafts awaiting approval. */
const getAutopilotPending = async (req, res) => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const posts = await AutopilotService.getPending(linkedinUserId);
    res.status(200).json({ success: true, data: posts });
  } catch (error) {
    handleError(res, error, 'getAutopilotPending');
  }
};

/** POST /api/agent/cron — external cron trigger (secret-protected). */
const cronTrigger = async (req, res) => {
  try {
    const parsed = cronTriggerSchema.parse(req.body);

    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || parsed.secret !== cronSecret) {
      res.status(401).json({ success: false, message: 'Unauthorized. Invalid cron secret.' });
      return;
    }

    const post = await AgentService.runPipeline(parsed.topic, parsed.linkedinUserId);
    res.status(200).json({ success: true, message: 'Cron-triggered pipeline completed.', data: post });
  } catch (error) {
    handleError(res, error, 'cronTrigger');
  }
};

module.exports = {
  getTrending,
  generate,
  createManual,
  publish,
  schedule,
  reschedule,
  updatePost,
  cancelScheduledPost,
  deletePost,
  getHistory,
  getQueue,
  cronTrigger,
  regenerateImage,
  uploadPostImage,
  serveImage,
  aiHooks,
  aiTransform,
  getAutopilot,
  updateAutopilot,
  getAutopilotPending,
  generateCarousel,
  publishCarousel,
  scheduleCarousel,
  downloadCarouselPdf,
  imageVariants,
  setImage,
  syncAnalytics,
  getBestTimes,
  getJobStatus,
};
