import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    rating: { type: Number, required: true },
    title: { type: String, default: '' },
    comment: { type: String, required: true },
    images: { type: [String], default: [] },
    isVerifiedPurchase: { type: Boolean, default: false },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
    },
  },
  {
    timestamps: true,
  }
);

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    price: {
      type: Number,
      required: true,
      default: 0,
    },
    originalPrice: {
      type: Number,
      default: 0,
    },
    image: {
      type: String, // We'll store the URL or path to the image
      required: true,
    },
    images: {
      type: [String],
      default: []
    },
    category: {
      type: String,
      required: true,
    },
    countInStock: {
      type: Number,
      required: true,
      default: 0,
    },
    rating: {
      type: Number,
      default: 0,
    },
    numReviews: {
      type: Number,
      default: 0,
    },
    reviews: [reviewSchema],
    visibility: {
      type: Boolean,
      default: true,
    },
    notify: {
      type: Boolean,
      default: false,
    },
    buy2Get1Free: {
      type: Boolean,
      default: false,
    },
    notifySubscribers: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }],
    keyBenefits: [{
      type: String
    }],
    ingredients: {
      type: String
    },
    highlights: [{
      type: String
    }],
    brand: {
      type: String
    },
    sku: {
      type: String
    },
    shelfLife: {
      type: String
    },
    madeIn: {
      type: String
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
);

productSchema.virtual('stock').get(function() {
  return this.countInStock;
});

productSchema.virtual('stockStatus').get(function() {
  if (this.notify) {
    return 'Notify';
  }
  if (this.countInStock > 0) {
    return `In Stock (${this.countInStock})`;
  }
  return 'Out of Stock';
});

productSchema.virtual('notifyStatus').get(function() {
  return this.notify ? 'Notify' : 'No Notify';
});

productSchema.virtual('canBuy').get(function() {
  return !this.notify && this.countInStock > 0;
});

productSchema.virtual('isPurchasable').get(function() {
  return !this.notify && this.countInStock > 0;
});

productSchema.virtual('discountPercentage').get(function() {
  if (this.originalPrice && this.originalPrice > this.price) {
    return Math.round(((this.originalPrice - this.price) / this.originalPrice) * 100);
  }
  return 0;
});

const Product = mongoose.model('Product', productSchema);

export default Product;
