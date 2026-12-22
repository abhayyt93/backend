import mongoose from 'mongoose';

const checkoutExitFeedbackSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    userName: {
      type: String,
      default: '',
    },
    userEmail: {
      type: String,
      default: '',
    },
    phoneNumber: {
      type: String,
      default: '',
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    razorpayOrderId: {
      type: String,
      default: '',
    },
    eventType: {
      type: String,
      enum: ['CHECKOUT_EXIT', 'PAYMENT_CANCELLED', 'ORDER_CANCELLED'],
      default: 'CHECKOUT_EXIT',
    },
    reasons: {
      type: [String],
      default: [],
    },
    otherReason: {
      type: String,
      default: '',
      trim: true,
    },
    cartAmount: {
      type: Number,
      default: 0,
    },
    items: [
      {
        product: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Product',
        },
        name: String,
        qty: Number,
        price: Number,
      },
    ],
    skipped: {
      type: Boolean,
      default: false,
    },
    source: {
      type: String,
      enum: ['website', 'app'],
      default: 'website',
    },
  },
  {
    timestamps: true,
  }
);

checkoutExitFeedbackSchema.index({ createdAt: -1 });
checkoutExitFeedbackSchema.index({ eventType: 1 });

const CheckoutExitFeedback = mongoose.model('CheckoutExitFeedback', checkoutExitFeedbackSchema);

export default CheckoutExitFeedback;
