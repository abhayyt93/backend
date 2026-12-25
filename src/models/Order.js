import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  userName: {
    type: String,
  },
  userEmail: {
    type: String,
  },
  deliveryAddress: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Saveaddress',
    required: true,
  },
  items: [
    {
      product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true,
      },
      productName: {
        type: String,
      },
      qty: {
        type: Number,
        required: true,
      },
      price: {
        type: Number,
        required: true,
      },
      freeQty: {
        type: Number,
        default: 0,
      },
      buy2Get1FreeApplied: {
        type: Boolean,
        default: false,
      }
    }
  ],
  amount: {
    type: Number,
    required: true,
  },
  paymentMethod: {
    type: String,
    enum: ['RAZORPAY', 'COD', 'PART_COD'],
    required: true,
  },
  paymentStatus: {
    type: String,
    enum: ['Pending', 'Paid', 'Failed'],
    default: 'Pending',
  },
  orderStatus: {
    type: String,
    enum: ['Placed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'],
    default: 'Placed',
  },
  razorpayOrderId: {
    type: String,
  },
  razorpayPaymentId: {
    type: String,
  },
  couponCode: {
    type: String,
  },
  discountAmount: {
    type: Number,
    default: 0,
  },
  totalFreeItems: {
    type: Number,
    default: 0,
  },
  bogoDiscountAmount: {
    type: Number,
    default: 0,
  },
  shiprocketOrderId: {
    type: String,
  },
  shiprocketShipmentId: {
    type: String,
  },
  deliveryFee: {
    type: Number,
    default: 0,
  },
  isDeliveryFeeRefundable: {
    type: Boolean,
    default: true,
  },
  upfrontAmount: {
    type: Number,
    default: 0,
  },
  upfrontPaymentStatus: {
    type: String,
    enum: ['Pending', 'Paid', 'Failed'],
    default: 'Pending',
  },
  paidAmount: {
    type: Number,
    default: 0,
  },
  balanceAmount: {
    type: Number,
    default: 0,
  },
  isCodUpfront: {
    type: Boolean,
    default: false,
  },
  shiprocketCodAmount: {
    type: Number,
    default: 0,
  },
  refundId: {
    type: String,
  },
  refundAmount: {
    type: Number,
  },
  metaTracking: {
    fbp: { type: String },
    fbc: { type: String },
    eventSourceUrl: { type: String },
    clientIp: { type: String },
    clientUserAgent: { type: String },
  },
  metaPurchaseSent: {
    type: Boolean,
    default: false,
  }
}, {
  timestamps: true,
});

const Order = mongoose.model('Order', orderSchema);

export default Order;
