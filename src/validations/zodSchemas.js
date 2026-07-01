const { z } = require('zod');

const topicField = z
  .string({ required_error: 'Topic is required.' })
  .min(3, { message: 'Topic must be at least 3 characters long.' })
  .max(500, { message: 'Topic must not exceed 500 characters.' });

const VALID_COLOR_THEMES = ['dark_tech', 'dark_gold', 'light_blue', 'pastel_purple', 'editorial', 'warm_cream', 'neon_aurora', 'emerald_lux', 'sunset_coral', 'mono_slate', 'grid_light', 'gradient_mesh', 'gradient_geo', 'gradient_aurora', 'sketch_notes', 'cartoon_doodle', 'dev_poster'];

const VALID_GRADIENTS = ['indigo', 'sunset', 'ocean', 'emerald', 'rose', 'amber', 'slate'];

const VALID_MESH_LAYOUTS = ['corners', 'bloom', 'band', 'mesh'];

const { VALID_FONT_STYLES } = require('../constants/fonts');

const generateSchema = z
  .object({
    mode: z.enum(['quick', 'detailed'], { required_error: 'Mode is required.' }),
    topic: topicField,
    postType: z.string().max(60).optional(),
    brief: z.string().max(2000).optional(),
    generateImage: z.boolean().optional(),
    colorTheme: z.enum(VALID_COLOR_THEMES).optional(),
  gradientPreset: z.enum(VALID_GRADIENTS).optional(),
    meshLayout: z.enum(VALID_MESH_LAYOUTS).optional(),
    fontStyle: z.enum(VALID_FONT_STYLES).optional(),
    brandHandle: z.string().max(50).optional(),
    provider: z.enum(['claude', 'free']).optional(),
  })
  .refine((data) => data.mode !== 'detailed' || (data.brief && data.brief.trim().length >= 10), {
    message: 'Detailed mode requires a brief of at least 10 characters.',
    path: ['brief'],
  });

const publishSchema = z.object({
  content: z.string().max(5000).optional(),
  includeImage: z.boolean().optional(),
});

const scheduleSchema = z.object({
  scheduledAt: z
    .string({ required_error: 'scheduledAt is required.' })
    .datetime({ message: 'scheduledAt must be a valid ISO 8601 datetime string.' }),
  content: z.string().max(5000).optional(),
});

const rescheduleSchema = z.object({
  scheduledAt: z
    .string({ required_error: 'scheduledAt is required.' })
    .datetime({ message: 'scheduledAt must be a valid ISO 8601 datetime string.' }),
});

const updatePostSchema = z.object({
  content: z.string().max(5000).optional(),
  topic: z.string().max(500).optional(),
  includeImage: z.boolean().optional(),
});

const cronTriggerSchema = z.object({
  topic: topicField,
  secret: z.string({ required_error: 'Secret is required.' }),
  linkedinUserId: z.string({ required_error: 'linkedinUserId is required.' }),
});

const TRANSFORM_ACTIONS = [
  'shorten',
  'expand',
  'punch_up',
  'add_cta',
  'fix_grammar',
  'professional',
  'casual',
  'format',
];

const aiHooksSchema = z.object({
  topic: topicField,
  postType: z.string().max(60).optional(),
  provider: z.enum(['claude', 'free']).optional(),
});

const aiTransformSchema = z.object({
  text: z.string({ required_error: 'text is required.' }).min(1).max(5000),
  action: z.enum(TRANSFORM_ACTIONS, { required_error: 'action is required.' }),
  provider: z.enum(['claude', 'free']).optional(),
});

const carouselGenerateSchema = z.object({
  topic: topicField,
  brief: z.string().max(2000).optional(),
  slideCount: z.number().int().min(3).max(10).optional(),
  slideStyle: z.enum(['text', 'image']).optional(),
  captionLength: z.enum(['short', 'detailed', 'standard']).optional(),
  provider: z.enum(['claude', 'free']).optional(),
  colorTheme: z.enum(VALID_COLOR_THEMES).optional(),
  gradientPreset: z.enum(VALID_GRADIENTS).optional(),
    meshLayout: z.enum(VALID_MESH_LAYOUTS).optional(),
    fontStyle: z.enum(VALID_FONT_STYLES).optional(),
  brandHandle: z.string().max(60).optional(),
  // What the corner badge / last-slide cue represents: an account ("Follow @x")
  // or the post topic (shown as a plain tag, no "Follow" verb).
  brandHandleType: z.enum(['account', 'topic']).optional(),
});

const slideSchema = z.object({
  title: z.string().max(80).optional(),
  body: z.string().max(280).optional(),
});

const carouselPublishSchema = z.object({
  caption: z.string().max(5000).optional(),
  slides: z.array(slideSchema).max(10).optional(),
});

const carouselScheduleSchema = z.object({
  scheduledAt: z
    .string({ required_error: 'scheduledAt is required.' })
    .datetime({ message: 'scheduledAt must be a valid ISO 8601 datetime string.' }),
  caption: z.string().max(5000).optional(),
  slides: z.array(slideSchema).max(10).optional(),
});

// Create a post from hand-written content (Prompt Studio) — no AI pipeline.
const manualCreateSchema = z.object({
  content: z.string({ required_error: 'content is required.' }).min(1).max(5000),
  topic: z.string().max(500).optional(),
  hashtags: z.array(z.string().max(60)).max(15).optional(),
  colorTheme: z.enum(VALID_COLOR_THEMES).optional(),
  gradientPreset: z.enum(VALID_GRADIENTS).optional(),
    meshLayout: z.enum(VALID_MESH_LAYOUTS).optional(),
    fontStyle: z.enum(VALID_FONT_STYLES).optional(),
  brandHandle: z.string().max(50).optional(),
});

const autopilotSchema = z.object({
  enabled: z.boolean().optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  hour: z.number().int().min(0).max(23).optional(),
  minute: z.number().int().min(0).max(59).optional(),
  tzOffset: z.number().int().min(-840).max(840).optional(),
  mode: z.enum(['approval', 'auto_publish']).optional(),
  provider: z.enum(['claude', 'free']).optional(),
  postType: z.string().max(60).optional(),
  generateImage: z.boolean().optional(),
  colorTheme: z.enum(VALID_COLOR_THEMES).optional(),
  gradientPreset: z.enum(VALID_GRADIENTS).optional(),
    meshLayout: z.enum(VALID_MESH_LAYOUTS).optional(),
    fontStyle: z.enum(VALID_FONT_STYLES).optional(),
  brandHandle: z.string().max(50).nullable().optional(),
  postFormat: z.enum(['text', 'carousel']).optional(),
  slideStyle: z.enum(['text', 'image']).optional(),
  slideCount: z.number().int().min(3).max(10).optional(),
  captionLength: z.enum(['short', 'standard', 'detailed']).optional(),
  brandHandleType: z.enum(['account', 'topic']).optional(),
});

// F9 — idea bank + recurring series.
const objectIdField = z
  .string()
  .regex(/^[a-f\d]{24}$/i, { message: 'Invalid id.' });

const seriesCreateSchema = z.object({
  name: z.string({ required_error: 'name is required.' }).trim().min(1).max(80),
  description: z.string().max(500).optional(),
  active: z.boolean().optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  color: z.string().max(30).nullable().optional(),
});

const seriesUpdateSchema = seriesCreateSchema.partial();

const ideaCreateSchema = z.object({
  title: z.string({ required_error: 'title is required.' }).trim().min(3).max(500),
  notes: z.string().max(2000).optional(),
  series: objectIdField.nullable().optional(),
  status: z.enum(['active', 'used', 'archived']).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
  postType: z.string().max(60).nullable().optional(),
  origin: z.enum(['user', 'trending']).optional(),
});

const ideaUpdateSchema = z.object({
  title: z.string().trim().min(3).max(500).optional(),
  notes: z.string().max(2000).optional(),
  series: objectIdField.nullable().optional(),
  status: z.enum(['active', 'used', 'archived']).optional(),
  priority: z.number().int().min(-100).max(100).optional(),
  postType: z.string().max(60).nullable().optional(),
});

module.exports = {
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
  seriesCreateSchema,
  seriesUpdateSchema,
  ideaCreateSchema,
  ideaUpdateSchema,
  TRANSFORM_ACTIONS,
};
