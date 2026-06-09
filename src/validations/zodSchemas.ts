import { z } from 'zod';

const topicField = z
  .string({ required_error: 'Topic is required.' })
  .min(3, { message: 'Topic must be at least 3 characters long.' })
  .max(500, { message: 'Topic must not exceed 500 characters.' });

export const generateSchema = z
  .object({
    mode: z.enum(['quick', 'detailed'], { required_error: 'Mode is required.' }),
    topic: topicField,
    postType: z.string().max(60).optional(),
    brief: z.string().max(2000).optional(),
  })
  .refine((data) => data.mode !== 'detailed' || (data.brief && data.brief.trim().length >= 10), {
    message: 'Detailed mode requires a brief of at least 10 characters.',
    path: ['brief'],
  });

export const publishSchema = z.object({
  content: z.string().max(5000).optional(),
});

export const scheduleSchema = z.object({
  scheduledAt: z
    .string({ required_error: 'scheduledAt is required.' })
    .datetime({ message: 'scheduledAt must be a valid ISO 8601 datetime string.' }),
  content: z.string().max(5000).optional(),
});

export const rescheduleSchema = z.object({
  scheduledAt: z
    .string({ required_error: 'scheduledAt is required.' })
    .datetime({ message: 'scheduledAt must be a valid ISO 8601 datetime string.' }),
});

export const updatePostSchema = z.object({
  content: z.string().max(5000).optional(),
  topic: z.string().max(500).optional(),
});

export const cronTriggerSchema = z.object({
  topic: topicField,
  secret: z.string({ required_error: 'Secret is required.' }),
  linkedinUserId: z.string({ required_error: 'linkedinUserId is required.' }),
});

export type GenerateInput = z.infer<typeof generateSchema>;
export type CronTriggerInput = z.infer<typeof cronTriggerSchema>;
