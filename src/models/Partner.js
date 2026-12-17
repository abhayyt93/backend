import mongoose from 'mongoose';

const partnerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide full name'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters long'],
      maxlength: [100, 'Name cannot exceed 100 characters']
    },
    phoneNumber: {
      type: String,
      default: '',
      trim: true,
      index: true
    },
    email: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
      index: true
    },
    companyName: {
      type: String,
      default: '',
      trim: true,
      maxlength: [150, 'Company name cannot exceed 150 characters']
    },
    partnerType: {
      type: String,
      default: 'General',
      trim: true,
      maxlength: [100, 'Partner type cannot exceed 100 characters']
    },
    city: {
      type: String,
      default: '',
      trim: true,
      maxlength: [100, 'City cannot exceed 100 characters']
    },
    state: {
      type: String,
      default: '',
      trim: true,
      maxlength: [100, 'State cannot exceed 100 characters']
    },
    country: {
      type: String,
      default: '',
      trim: true,
      maxlength: [100, 'Country cannot exceed 100 characters']
    },
    pincode: {
      type: String,
      default: '',
      trim: true,
      maxlength: [20, 'Pincode cannot exceed 20 characters']
    },
    website: {
      type: String,
      default: '',
      trim: true,
      maxlength: [255, 'Website URL cannot exceed 255 characters']
    },
    gstNumber: {
      type: String,
      default: '',
      trim: true,
      uppercase: true,
      maxlength: [30, 'GST number cannot exceed 30 characters']
    },
    message: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Message cannot exceed 2000 characters']
    },
    attachments: {
      type: [String],
      default: []
    },
    extraFields: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    status: {
      type: String,
      enum: ['Pending', 'Under Review', 'Contacted', 'Approved', 'Rejected', 'Closed'],
      default: 'Pending'
    },
    adminNotes: {
      type: String,
      default: '',
      trim: true
    },
    source: {
      type: String,
      default: 'website',
      trim: true
    },
    ipAddress: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true,
    collection: 'partners'
  }
);

// Virtual aliases so responses and consumers can use mobile or phone interchangeably
partnerSchema.virtual('mobile').get(function () {
  return this.phoneNumber;
});

partnerSchema.virtual('phone').get(function () {
  return this.phoneNumber;
});

partnerSchema.virtual('zipCode').get(function () {
  return this.pincode;
});

partnerSchema.set('toJSON', { virtuals: true });
partnerSchema.set('toObject', { virtuals: true });

// Indexes for duplicate checks, filtering & sorting
partnerSchema.index({ phoneNumber: 1, createdAt: -1 });
partnerSchema.index({ email: 1, createdAt: -1 });
partnerSchema.index({ status: 1, createdAt: -1 });

const Partner = mongoose.model('Partner', partnerSchema);

export default Partner;
