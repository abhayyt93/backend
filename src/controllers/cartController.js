import Cart from '../models/Cart.js';
import Product from '../models/Product.js';
import { sendToUser } from '../services/fcmService.js';
import {
  getBogoSettings,
  isProductBogoEligible,
  calculateBogoFreeQty,
} from '../utils/bogoHelper.js';

/**
 * Enrich a populated Cart document with Buy 2 Get 1 Free eligibility,
 * free item counts, savings, and cart summary.
 */
const formatCartResponse = (cart, globalBogo, offerVisible = true, extra = {}) => {
  const cartObj = cart.toObject ? cart.toObject() : { ...cart };

  let totalPaidItems = 0;
  let totalFreeItems = 0;
  let subtotal = 0;
  let estimatedSavings = 0;
  let buy2Get1FreeEligibleCount = 0;
  let buy2Get1FreeAppliedCount = 0;

  cartObj.items = (cartObj.items || []).map((item) => {
    const product = item.product;
    const price = Number(product?.price) || 0;
    const qty = Number(item.quantity) || 0;
    const eligible = isProductBogoEligible(product, globalBogo, offerVisible);
    const potentialFreeQty = calculateBogoFreeQty(qty, eligible);
    const selected = Boolean(item.buy2Get1FreeSelected && eligible && qty >= 2);
    const freeQty = selected ? potentialFreeQty : 0;
    const itemTotal = price * qty;
    const savings = freeQty * price;

    let offerStatus = 'NOT_ELIGIBLE';
    let offerMessage = null;

    if (eligible) {
      if (selected) {
        offerStatus = 'APPLIED';
        offerMessage = `2 Pe 1 Free Applied! You get ${freeQty} item(s) FREE.`;
        buy2Get1FreeAppliedCount += 1;
      } else if (qty >= 2) {
        offerStatus = 'ELIGIBLE_NOT_SELECTED';
        offerMessage = `2 Pe 1 Free Unlocked! Select this offer to get ${potentialFreeQty} item(s) FREE.`;
        buy2Get1FreeEligibleCount += 1;
      } else {
        offerStatus = 'ADD_ONE_MORE';
        offerMessage = 'Add 1 more to unlock Buy 2 Get 1 Free!';
      }
    }

    totalPaidItems += qty;
    totalFreeItems += freeQty;
    subtotal += itemTotal;
    estimatedSavings += savings;

    return {
      ...item,
      buy2Get1FreeEligible: eligible,
      buy2Get1FreeSelected: selected,
      freeQuantity: freeQty,
      potentialFreeQuantity: potentialFreeQty,
      totalDeliverableQuantity: qty + freeQty,
      itemTotal,
      savings,
      offerStatus,
      offerMessage,
    };
  });

  cartObj.summary = {
    totalPaidItems,
    totalFreeItems,
    totalDeliverableItems: totalPaidItems + totalFreeItems,
    subtotal,
    estimatedSavings,
    buy2Get1FreeEligibleCount,
    buy2Get1FreeAppliedCount,
  };

  return {
    ...cartObj,
    ...extra,
  };
};

// @desc    Get user cart
// @route   GET /api/cart
// @access  Private
export const getCart = async (req, res) => {
  try {
    let cart = await Cart.findOne({ user: req.user._id }).populate('items.product');

    if (!cart) {
      cart = await Cart.create({ user: req.user._id, items: [] });
    }

    const { globalBogo, offerVisible } = await getBogoSettings();
    res.json(formatCartResponse(cart, globalBogo, offerVisible, { offerVisible }));
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// @desc    Add item to cart or update quantity
// @route   POST /api/cart/add
// @access  Private
export const addToCart = async (req, res) => {
  try {
    const { productId, quantity, selectBuy2Get1Free } = req.body;

    if (!productId) {
      return res.status(400).json({ message: 'Product ID is required' });
    }

    const qty = Number(quantity) || 1;

    // Check if product exists
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    // Check if product is in Notify mode (cannot be bought)
    if (product.notify) {
      return res.status(400).json({
        success: false,
        message: `"${product.name}" is currently in Notify mode and cannot be added to cart.`,
        notify: true,
        canBuy: false,
      });
    }

    const { globalBogo, offerVisible } = await getBogoSettings();
    const eligible = isProductBogoEligible(product, globalBogo, offerVisible);

    let cart = await Cart.findOne({ user: req.user._id });
    let previousQty = 0;
    let updatedItem = null;

    if (!cart) {
      if (qty > 0) {
        const potentialFree = calculateBogoFreeQty(qty, eligible);
        const shouldSelect = Boolean(selectBuy2Get1Free && eligible && qty >= 2);
        const freeQty = shouldSelect ? potentialFree : 0;

        if (qty + freeQty > product.countInStock) {
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for ${product.name}. Available: ${product.countInStock}`,
          });
        }

        cart = await Cart.create({
          user: req.user._id,
          items: [
            {
              product: productId,
              quantity: qty,
              buy2Get1FreeSelected: shouldSelect,
              freeQuantity: freeQty,
            },
          ],
        });
        updatedItem = cart.items[0];
      } else {
        cart = await Cart.create({
          user: req.user._id,
          items: [],
        });
      }
    } else {
      const itemIndex = cart.items.findIndex((p) => p.product.toString() === productId);

      if (itemIndex > -1) {
        previousQty = cart.items[itemIndex].quantity;
        const newQty = previousQty + qty;

        if (newQty <= 0) {
          cart.items.splice(itemIndex, 1);
        } else {
          let shouldSelect = cart.items[itemIndex].buy2Get1FreeSelected;
          if (selectBuy2Get1Free !== undefined) {
            shouldSelect = Boolean(selectBuy2Get1Free);
          }
          if (!eligible || newQty < 2) {
            shouldSelect = false;
          }

          const freeQty = shouldSelect ? calculateBogoFreeQty(newQty, eligible) : 0;
          if (newQty + freeQty > product.countInStock) {
            return res.status(400).json({
              success: false,
              message: `Insufficient stock for ${product.name}. Available: ${product.countInStock}`,
            });
          }

          cart.items[itemIndex].quantity = newQty;
          cart.items[itemIndex].buy2Get1FreeSelected = shouldSelect;
          cart.items[itemIndex].freeQuantity = freeQty;
          updatedItem = cart.items[itemIndex];
        }
      } else if (qty > 0) {
        const shouldSelect = Boolean(selectBuy2Get1Free && eligible && qty >= 2);
        const freeQty = shouldSelect ? calculateBogoFreeQty(qty, eligible) : 0;

        if (qty + freeQty > product.countInStock) {
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for ${product.name}. Available: ${product.countInStock}`,
          });
        }

        cart.items.push({
          product: productId,
          quantity: qty,
          buy2Get1FreeSelected: shouldSelect,
          freeQuantity: freeQty,
        });
        updatedItem = cart.items[cart.items.length - 1];
      }
      await cart.save();
    }

    await cart.populate('items.product');

    let offerNotification = null;
    const newQty = updatedItem ? updatedItem.quantity : 0;

    if (eligible && newQty >= 2) {
      const potentialFree = calculateBogoFreeQty(newQty, eligible);

      offerNotification = {
        show: true,
        type: 'BUY_2_GET_1_FREE',
        productId: product._id.toString(),
        productName: product.name,
        title: 'Buy 2 Get 1 Free Offer Unlocked!',
        message: updatedItem.buy2Get1FreeSelected
          ? `2 Pe 1 Free applied on ${product.name}! You get ${potentialFree} item(s) FREE.`
          : `Aapne ${product.name} ki ${newQty} quantity add ki hai! 2 pe 1 FREE offer select karke ${potentialFree} item(s) bilkul FREE paayein.`,
        freeQuantity: potentialFree,
        canSelectOffer: !updatedItem.buy2Get1FreeSelected,
        alreadySelected: Boolean(updatedItem.buy2Get1FreeSelected),
      };

      // Trigger in-app + FCM push notification when user crosses into >= 2 quantity
      if (previousQty < 2) {
        sendToUser({
          userId: req.user._id,
          title: 'Buy 2 Get 1 Free Offer!',
          body: `Aapne ${product.name} ki ${newQty} quantity add ki hai! 2 pe 1 FREE section select karein aur ${potentialFree} ${product.name} FREE paayein.`,
          category: 'offer',
          type: 'BUY_2_GET_1_FREE',
          imageUrl: product.image || '',
          data: {
            productId: product._id.toString(),
            quantity: newQty,
            freeQuantity: potentialFree,
            offerType: 'BUY_2_GET_1_FREE',
            action: 'SELECT_BUY_2_GET_1',
          },
        }).catch((err) => {
          console.error('Failed to send BOGO 2-qty notification:', err.message);
        });
      }
    }

    res.json(
      formatCartResponse(cart, globalBogo, offerVisible, {
        offerVisible,
        ...(offerNotification ? { offerNotification } : {}),
      })
    );
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// @desc    Select or deselect Buy 2 Get 1 Free offer on cart item(s)
// @route   POST /api/cart/select-offer
// @access  Private
export const selectBuy2Get1Offer = async (req, res) => {
  try {
    const { productId, selected = true, autoAddToTwo = false } = req.body;
    const isSelected = Boolean(selected);
    const { globalBogo, offerVisible } = await getBogoSettings();

    let cart = await Cart.findOne({ user: req.user._id });
    if (!cart) {
      cart = await Cart.create({ user: req.user._id, items: [] });
    }

    if (productId) {
      const product = await Product.findById(productId);
      if (!product) {
        return res.status(404).json({ message: 'Product not found' });
      }
      if (product.notify) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is currently in Notify mode and cannot be purchased.`,
        });
      }

      const eligible = isProductBogoEligible(product, globalBogo, offerVisible);
      if (isSelected && !eligible) {
        return res.status(400).json({
          success: false,
          message: `"${product.name}" is not eligible for Buy 2 Get 1 Free.`,
        });
      }

      let itemIndex = cart.items.findIndex((p) => p.product.toString() === productId);

      // If user clicked "Select 2 pe 1 Free" directly from the section, ensure qty >= 2
      if (isSelected && autoAddToTwo) {
        if (itemIndex === -1) {
          cart.items.push({
            product: productId,
            quantity: 2,
            buy2Get1FreeSelected: false,
            freeQuantity: 0,
          });
          itemIndex = cart.items.length - 1;
        } else if (cart.items[itemIndex].quantity < 2) {
          cart.items[itemIndex].quantity = 2;
        }
      }

      if (itemIndex === -1) {
        return res.status(404).json({
          success: false,
          message: 'Product not found in cart. Add at least 2 quantity first.',
        });
      }

      const item = cart.items[itemIndex];
      if (isSelected) {
        if (item.quantity < 2) {
          return res.status(400).json({
            success: false,
            message: 'Minimum 2 quantity is required to apply Buy 2 Get 1 Free.',
          });
        }
        const freeQty = calculateBogoFreeQty(item.quantity, eligible);
        if (item.quantity + freeQty > product.countInStock) {
          return res.status(400).json({
            success: false,
            message: `Insufficient stock for "${product.name}" with free item. Required: ${item.quantity + freeQty}, Available: ${product.countInStock}`,
          });
        }
        item.buy2Get1FreeSelected = true;
        item.freeQuantity = freeQty;
      } else {
        item.buy2Get1FreeSelected = false;
        item.freeQuantity = 0;
      }
    } else {
      // Apply/remove for all eligible items with quantity >= 2
      await cart.populate('items.product');
      for (const item of cart.items) {
        const product = item.product;
        const eligible = isProductBogoEligible(product, globalBogo, offerVisible);
        if (isSelected && eligible && item.quantity >= 2) {
          const freeQty = calculateBogoFreeQty(item.quantity, eligible);
          if (item.quantity + freeQty <= product.countInStock) {
            item.buy2Get1FreeSelected = true;
            item.freeQuantity = freeQty;
          }
        } else if (!isSelected) {
          item.buy2Get1FreeSelected = false;
          item.freeQuantity = 0;
        }
      }
    }

    await cart.save();
    await cart.populate('items.product');

    res.json(
      formatCartResponse(cart, globalBogo, offerVisible, {
        success: true,
        offerVisible,
        message: isSelected
          ? 'Buy 2 Get 1 Free offer selected!'
          : 'Buy 2 Get 1 Free offer removed.',
      })
    );
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// @desc    Remove item from cart
// @route   DELETE /api/cart/remove/:productId
// @access  Private
export const removeFromCart = async (req, res) => {
  try {
    const { productId } = req.params;

    const cart = await Cart.findOne({ user: req.user._id });

    if (!cart) {
      return res.status(404).json({ message: 'Cart not found' });
    }

    cart.items = cart.items.filter((p) => p.product.toString() !== productId);

    await cart.save();
    await cart.populate('items.product');

    const { globalBogo, offerVisible } = await getBogoSettings();
    res.json(formatCartResponse(cart, globalBogo, offerVisible, { offerVisible }));
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// @desc    Clear user cart
// @route   DELETE /api/cart/clear
// @access  Private
export const clearCart = async (req, res) => {
  try {
    const cart = await Cart.findOne({ user: req.user._id });

    if (cart) {
      cart.items = [];
      await cart.save();
    }

    res.json({ message: 'Cart cleared successfully', cart });
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};
