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
    companyName: {
      type: String,
      default: '',
      trim: true,
      maxlength: [150, 'Company name cannot exceed 150 characters']
    },
    city: {
      type: String,
      required: [true, 'Please provide city'],
      trim: true,
      maxlength: [100, 'City cannot exceed 100 characters']
    },
    state: {
      type: String,
      required: [true, 'Please provide state'],
      trim: true,
      maxlength: [100, 'State cannot exceed 100 characters']
    },
    country: {
      type: String,
      required: [true, 'Please provide country'],
      trim: true,
      maxlength: [100, 'Country cannot exceed 100 characters']
    },
    zipCode: {
      type: String,
      required: [true, 'Please provide zip / postal code'],
      trim: true,
      maxlength: [20, 'Zip code cannot exceed 20 characters']
    },
    email: {
      type: String,
      required: [true, 'Please provide email address'],
      trim: true,
      lowercase: true,
      index: true
    },
    phoneNumber: {
      type: String,
      required: [true, 'Please provide phone number'],
      trim: true,
      index: true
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

// Virtual aliases so responses and consumers can use phone/mobile/pincode interchangeably
partnerSchema.virtual('phone').get(function () {
  return this.phoneNumber;
});

partnerSchema.virtual('mobile').get(function () {
  return this.phoneNumber;
});

partnerSchema.virtual('pincode').get(function () {
  return this.zipCode || this._doc?.pincode || '';
});

partnerSchema.set('toJSON', { virtuals: true });
partnerSchema.set('toObject', { virtuals: true });

// Indexes for duplicate checks, filtering & sorting
partnerSchema.index({ phoneNumber: 1, createdAt: -1 });
partnerSchema.index({ email: 1, createdAt: -1 });
partnerSchema.index({ status: 1, createdAt: -1 });

const Partner = mongoose.model('Partner', partnerSchema);

export default Partner;
