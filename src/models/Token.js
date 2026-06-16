const mongoose = require('mongoose');
const { Schema } = mongoose;

const TokenSchema = new Schema(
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
      default: '',
    },
    linkedInPersonUrn: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

const Token = mongoose.model('Token', TokenSchema);

module.exports = { Token };
