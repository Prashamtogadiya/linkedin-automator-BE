import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IRefreshToken {
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface IUser extends Document {
  _id: Types.ObjectId;
  email: string;
  name: string;
  password: string;
  linkedinUserId: string | null;
  linkedinPersonUrn: string | null;
  refreshTokens: IRefreshToken[];
  createdAt: Date;
  updatedAt: Date;
}

const RefreshTokenSchema = new Schema<IRefreshToken>(
  {
    tokenHash: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { _id: false }
);

const UserSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      index: true,
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
    },
    linkedinUserId: {
      type: String,
      default: null,
      sparse: true,
      index: true,
    },
    linkedinPersonUrn: {
      type: String,
      default: null,
    },
    refreshTokens: {
      type: [RefreshTokenSchema],
      default: [],
    },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>('User', UserSchema);
