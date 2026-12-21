import mongoose from 'mongoose';

const settingSchema = new mongoose.Schema(
  {
    subscriptionAmount: {
      type: Number,
      default: 149,
      required: true
    },
    buy2Get1FreeForAll: {
      type: Boolean,
      default: false,
    },
    buy2Get1OfferVisible: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

const Setting = mongoose.model('Setting', settingSchema);

export default Setting;
