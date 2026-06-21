const { z } = require('zod');

const topicField = z
  .string({ required_error: 'Topic is required.' })
  .min(3, { message: 'Topic must be at least 3 characters long.' })
  .max(500, { message: 'Topic must not exceed 500 characters.' });

const VALID_COLOR_THEMES = ['dark_tech', 'dark_gold', 'light_blue', 'pastel_purple', 'editorial', 'warm_cream', 'sketch_notes', 'cartoon_doodle'];

const generateSchema = z
  .object({
    mode: z.enum(['quick', 'detailed'], { required_error: 'Mode is required.' }),
    topic: topicField,
    postType: z.string().max(60).optional(),
    brief: z.string().max(2000).optional(),
    generateImage: z.boolean().optional(),
    colorTheme: z.enum(VALID_COLOR_THEMES).optional(),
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

module.exports = {
  generateSchema,
  publishSchema,
  scheduleSchema,
  rescheduleSchema,
  updatePostSchema,
  cronTriggerSchema,
};
