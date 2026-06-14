import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IToken extends Document {
  userId: Types.ObjectId;
  linkedinUserId: string;
  platform: string;
  accessToken: string;   // AES-256-GCM encrypted
  refreshToken: string;  // AES-256-GCM encrypted
  linkedInPersonUrn: string;
  createdAt: Date;
  updatedAt: Date;
}

const TokenSchema = new Schema<IToken>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    linkedinUserId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    platform: {
      type: String,
      default: 'linkedin',
    },
    accessToken: {
      type: String,
      required: true,
    },
    refreshToken: {
      type: String,
      required: true,
    },
    linkedInPersonUrn: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

export const Token = mongoose.model<IToken>('Token', TokenSchema);
