import mongoose from 'mongoose';

const reportSchema = new mongoose.Schema(
  {
    reporter_user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    reported_user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    content_id: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    content_type: {
      type: String,
      required: true,
      enum: ['post', 'comment', 'user', 'review', 'other'],
      lowercase: true,
      trim: true,
      default: 'post',
    },
    reason: {
      type: String,
      required: [true, 'Please provide a reason for reporting this content'],
      trim: true,
    },
    details: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: ['pending', 'reviewed', 'resolved', 'dismissed', 'removed'],
      default: 'pending',
      index: true,
    },
    admin_notes: {
      type: String,
      trim: true,
      default: '',
    },
    reviewed_at: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Prevent duplicate pending reports by the same reporter for the same content item
reportSchema.index({ reporter_user_id: 1, content_id: 1, content_type: 1 });

const Report = mongoose.model('Report', reportSchema);

export default Report;
