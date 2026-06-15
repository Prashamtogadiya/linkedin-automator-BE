import mongoose, { Document, Schema } from 'mongoose';

export type PostStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED';

export type GenerateMode = 'quick' | 'detailed' | 'cron';

export interface IPost extends Document {
  linkedinUserId: string;
  topic: string;
  mode: GenerateMode;
  postType: string;
  brief: string;
  rawResearch: string;
  content: string;
  hashtags: string[];
  status: PostStatus;
  scheduledAt: Date | undefined;
  linkedinPostId: string;
  errorMessage: string;
  createdAt: Date;
  updatedAt: Date;
}

const PostSchema = new Schema<IPost>(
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
    postType: {
      type: String,
    },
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
  },
  {
    timestamps: true,
  }
);

export const Post = mongoose.model<IPost>('Post', PostSchema);
