import { Request, Response } from 'express';
import { AgentService } from '../services/agent.service';
import { Post } from '../models/Post';
import {
  generateSchema,
  publishSchema,
  scheduleSchema,
  rescheduleSchema,
  updatePostSchema,
  cronTriggerSchema,
} from '../validations/zodSchemas';
import { ZodError } from 'zod';
import { AuthRequest } from '../middleware/auth';

function getLinkedInUserId(req: Request): string {
  const id = (req as AuthRequest).linkedinUserId;
  if (!id) throw new Error('[Agent] linkedinUserId missing — requireLinkedIn middleware must precede this handler.');
  return id;
}

function handleError(res: Response, error: unknown, context: string): void {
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

function futureDate(res: Response, raw: string): Date | null {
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

/** GET /api/agent/trending — AI-researched trending SWE topics. */
export const getTrending = async (req: Request, res: Response): Promise<void> => {
  try {
    const force = req.query.refresh === 'true';
    const topics = await AgentService.getTrendingTopics(force);
    res.status(200).json({ success: true, data: topics });
  } catch (error) {
    handleError(res, error, 'getTrending');
  }
};

/** POST /api/agent/generate — research+write+critic+humanize, save DRAFT, return (no publish). */
export const generate = async (req: Request, res: Response): Promise<void> => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = generateSchema.parse(req.body);

    const post = await AgentService.generateDraft({
      linkedinUserId,
      mode: parsed.mode,
      topic: parsed.topic,
      postType: parsed.postType,
      brief: parsed.brief,
    });

    res.status(200).json({ success: true, message: 'Draft generated.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'generate');
  }
};

/** POST /api/agent/:postId/publish — publish a draft now (optionally with edited content). */
export const publish = async (req: Request, res: Response): Promise<void> => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const parsed = publishSchema.parse(req.body);
    const post = await AgentService.publishPost(String(req.params.postId), linkedinUserId, parsed.content);
    res.status(200).json({ success: true, message: 'Post published.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'publish');
  }
};

/** POST /api/agent/:postId/schedule — schedule a draft (optionally with edited content). */
export const schedule = async (req: Request, res: Response): Promise<void> => {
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
export const reschedule = async (req: Request, res: Response): Promise<void> => {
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
export const updatePost = async (req: Request, res: Response): Promise<void> => {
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
export const cancelScheduledPost = async (req: Request, res: Response): Promise<void> => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const post = await AgentService.cancelSchedule(String(req.params.postId), linkedinUserId);
    res.status(200).json({ success: true, message: 'Schedule cancelled.', data: post.toObject() });
  } catch (error) {
    handleError(res, error, 'cancelScheduledPost');
  }
};

/** DELETE /api/agent/:postId — permanently delete a DRAFT or FAILED post. */
export const deletePost = async (req: Request, res: Response): Promise<void> => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    await AgentService.deletePost(String(req.params.postId), linkedinUserId);
    res.status(200).json({ success: true, message: 'Post deleted.' });
  } catch (error) {
    handleError(res, error, 'deletePost');
  }
};

/** GET /api/agent/history — current user's posts, optional ?status= filter. */
export const getHistory = async (req: Request, res: Response): Promise<void> => {
  try {
    const linkedinUserId = getLinkedInUserId(req);
    const status = req.query.status as string | undefined;

    const filter: Record<string, unknown> = { linkedinUserId };
    if (status) filter.status = status;

    const posts = await Post.find(filter).sort({ createdAt: -1 }).lean();
    res.status(200).json({ success: true, data: posts });
  } catch (error) {
    handleError(res, error, 'getHistory');
  }
};

/** GET /api/agent/queue — current user's SCHEDULED posts, soonest first. */
export const getQueue = async (req: Request, res: Response): Promise<void> => {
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

/** POST /api/agent/cron — external cron trigger (secret-protected). */
export const cronTrigger = async (req: Request, res: Response): Promise<void> => {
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
