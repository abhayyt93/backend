import mongoose from 'mongoose';

const blockedUserSchema = new mongoose.Schema(
  {
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    blocked_user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    reason: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

blockedUserSchema.index({ user_id: 1, blocked_user_id: 1 }, { unique: true });

const BlockedUser = mongoose.model('BlockedUser', blockedUserSchema);

export default BlockedUser;
