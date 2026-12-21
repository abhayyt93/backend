import Setting from '../models/Setting.js';

/**
 * Fetch Buy 2 Get 1 Free settings (global toggle & website/app visibility).
 * @returns {Promise<{ globalBogo: boolean, offerVisible: boolean }>}
 */
export const getBogoSettings = async () => {
  const settings = await Setting.findOne().lean();
  return {
    globalBogo: Boolean(settings?.buy2Get1FreeForAll),
    offerVisible: settings?.buy2Get1OfferVisible !== false,
  };
};

/**
 * Check if the store-wide Buy 2 Get 1 Free offer is enabled in Settings.
 * @returns {Promise<boolean>}
 */
export const isGlobalBogoEnabled = async () => {
  const { globalBogo } = await getBogoSettings();
  return globalBogo;
};

/**
 * Check if a product is eligible for the Buy 2 Get 1 Free offer.
 * Respects admin hide/unhide visibility toggle.
 * @param {Object} product - Product document or plain object
 * @param {boolean} [globalBogo=false] - Whether global BOGO is enabled
 * @param {boolean} [offerVisible=true] - Whether BOGO offer is visible on website/app
 * @returns {boolean}
 */
export const isProductBogoEligible = (product, globalBogo = false, offerVisible = true) => {
  if (!offerVisible || !product || product.notify) return false;
  return Boolean(product.buy2Get1Free === true || globalBogo);
};

/**
 * Calculate free quantity for a given paid quantity under Buy 2 Get 1 Free.
 * Every 2 paid units grant 1 free unit.
 * @param {number} quantity
 * @param {boolean} isEligible
 * @returns {number}
 */
export const calculateBogoFreeQty = (quantity, isEligible) => {
  const qty = Number(quantity) || 0;
  if (!isEligible || qty < 2) return 0;
  return Math.floor(qty / 2);
};

/**
 * Build standardized Buy 2 Get 1 Free offer metadata for a product.
 * @param {Object} product
 * @param {boolean} [globalBogo=false]
 * @param {boolean} [offerVisible=true]
 * @returns {Object}
 */
export const getProductBogoFields = (product, globalBogo = false, offerVisible = true) => {
  const eligible = isProductBogoEligible(product, globalBogo, offerVisible);
  return {
    buy2Get1Free: eligible,
    offerTag: eligible ? 'Buy 2 Get 1 Free' : null,
    offerBadge: eligible ? '2 Pe 1 Free' : null,
    offerDetails: eligible
      ? {
          code: 'BUY2GET1',
          title: 'Buy 2 Get 1 Free',
          minQuantity: 2,
          freeQuantityPerSet: 1,
          description: 'Add 2 quantity to unlock 1 FREE item!',
        }
      : null,
  };
};
