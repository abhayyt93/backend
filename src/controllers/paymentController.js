import Razorpay from 'razorpay';
import crypto from 'crypto';
import Order from '../models/Order.js';
import User from '../models/User.js';
import Saveaddress from '../models/Saveaddress.js';
import Product from '../models/Product.js';
import Cart from '../models/Cart.js';
import {
  getBogoSettings,
  isProductBogoEligible,
  calculateBogoFreeQty,
} from '../utils/bogoHelper.js';
import { createShiprocketOrder, trackShiprocketOrder, cancelShiprocketOrder } from '../services/shiprocketService.js';
import { 
  sendOrderConfirmationSMS, 
  sendOrderCancelledSMS,
  sendPaymentConfirmationSMS,
  sendPaymentPendingFailedSMS,
  sendRefundUpdateSMS
} from '../config/smsService.js';
import { isKreatoHubEntity, isKreatoHubWebhookPayload, isKreatoHubOrderById } from '../utils/razorpayAppFilter.js';
import {
  extractMetaTrackingFromRequest,
  getOrderMetaEventId,
  sendOrderPurchaseEvent,
} from '../services/metaCapiService.js';

// ---- RAZORPAY & COD LOGIC ----

/**
 * Validate stock, notify status, and apply Buy 2 Get 1 Free free-item counts
 * for order items across Razorpay, PART_COD, and COD orders.
 */
const validateAndEnrichOrderItems = async (items, userId) => {
  const { globalBogo, offerVisible } = await getBogoSettings();
  const userCart = userId ? await Cart.findOne({ user: userId }).lean() : null;
  const cartBogoMap = new Map();
  if (userCart?.items) {
    for (const ci of userCart.items) {
      if (ci.buy2Get1FreeSelected) {
        cartBogoMap.set(ci.product.toString(), true);
      }
    }
  }

  let totalFreeItems = 0;
  let bogoDiscountAmount = 0;
  const enrichedItems = [];

  for (const item of items) {
    const product = await Product.findById(item.product);
    if (!product) {
      const err = new Error('Product not found');
      err.statusCode = 404;
      throw err;
    }
    if (product.notify) {
      const err = new Error(`"${product.name}" is currently in Notify mode and cannot be purchased.`);
      err.statusCode = 400;
      throw err;
    }

    const paidQty = Number(item.qty) || 0;
    const eligible = isProductBogoEligible(product, globalBogo, offerVisible);
    const requestedBogo = Boolean(
      item.buy2Get1FreeApplied ||
      item.selectBuy2Get1Free ||
      cartBogoMap.get(product._id.toString())
    );
    const bogoApplied = eligible && requestedBogo && paidQty >= 2;
    const freeQty = bogoApplied ? calculateBogoFreeQty(paidQty, eligible) : 0;
    const totalRequiredStock = paidQty + freeQty;

    if (totalRequiredStock > product.countInStock) {
      const err = new Error(
        `Insufficient stock for ${product.name}. Required: ${totalRequiredStock}${freeQty > 0 ? ` (${paidQty} + ${freeQty} free)` : ''}, Available: ${product.countInStock}`
      );
      err.statusCode = 400;
      throw err;
    }

    totalFreeItems += freeQty;
    bogoDiscountAmount += freeQty * (Number(product.price) || 0);

    enrichedItems.push({
      ...item,
      productName: product.name,
      qty: paidQty,
      freeQty,
      buy2Get1FreeApplied: bogoApplied,
    });
  }

  return { enrichedItems, totalFreeItems, bogoDiscountAmount };
};

// @desc    Create a new order (Razorpay)
// @route   POST /api/payment/razorpay/create
// @access  Private
export const createRazorpayOrder = async (req, res, next) => {
  try {
    console.log("RECEIVED RAZORPAY PAYLOAD:", req.body);
    const { amount, deliveryAddressId, items, couponCode, discountAmount } = req.body;

    if (!amount || !deliveryAddressId || !items || items.length === 0) {
      res.status(400);
      throw new Error('Amount, delivery address, and items are required');
    }

    // Validate stock, notify status, and Buy 2 Get 1 Free items
    let enriched;
    try {
      enriched = await validateAndEnrichOrderItems(items, req.user.id);
    } catch (validationErr) {
      res.status(validationErr.statusCode || 400);
      throw validationErr;
    }

    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });

    const options = {
      amount: amount * 100, // amount in the smallest currency unit (paise)
      currency: "INR",
      receipt: `receipt_order_${Date.now()}`
    };

    const razorpayOrder = await instance.orders.create(options);

    // Save initial order in our database as pending
    const order = new Order({
      user: req.user.id,
      userName: req.user.name,
      userEmail: req.user.email,
      deliveryAddress: deliveryAddressId,
      amount,
      items: enriched.enrichedItems,
      couponCode: couponCode || null,
      discountAmount: discountAmount || 0,
      totalFreeItems: enriched.totalFreeItems,
      bogoDiscountAmount: enriched.bogoDiscountAmount,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'Pending',
      razorpayOrderId: razorpayOrder.id,
      metaTracking: extractMetaTrackingFromRequest(req),
    });
    
    await order.save();

    res.status(200).json({
      success: true,
      order: razorpayOrder,
    });
  } catch (error) {
    console.error("Razorpay Error:", error);
    next(error);
  }
};

// @desc    Verify Razorpay payment
// @route   POST /api/payment/razorpay/verify
// @access  Private
export const verifyRazorpayPayment = async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest('hex');

    const isAuthentic = expectedSignature === razorpay_signature;

    if (isAuthentic) {
      // Find the order and update status
      const order = await Order.findOne({ razorpayOrderId: razorpay_order_id }).populate('items.product');
      
      if (!order) {
        res.status(404);
        throw new Error('Order not found in database');
      }

      order.paymentStatus = 'Paid';
      order.razorpayPaymentId = razorpay_payment_id;
      await order.save();

      // Push to Shiprocket
      try {
        const user = await User.findById(order.user);
        const address = await Saveaddress.findById(order.deliveryAddress);
        if (user && address) {
          const shiprocketResponse = await createShiprocketOrder(order, user, address, 'Prepaid');
          if (shiprocketResponse && shiprocketResponse.order_id) {
            order.shiprocketOrderId = shiprocketResponse.order_id.toString();
            order.shiprocketShipmentId = shiprocketResponse.shipment_id.toString();
            await order.save();
          }
        }
      } catch (shiprocketErr) {
        console.error("Failed to push to Shiprocket (Prepaid):", shiprocketErr);
      }

      // Send Order & Payment Confirmation SMS + Meta CAPI Purchase
      try {
        const user = await User.findById(order.user);
        const address = await Saveaddress.findById(order.deliveryAddress);
        const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
        if (recipientPhone) {
          sendOrderConfirmationSMS(recipientPhone, order._id.toString()).catch(err => {
            console.error("Failed to send Razorpay order confirmation SMS:", err.message);
          });
          sendPaymentConfirmationSMS(recipientPhone, order._id.toString()).catch(err => {
            console.error("Failed to send Razorpay payment confirmation SMS:", err.message);
          });
        }
        sendOrderPurchaseEvent(order, { user, address, req }).catch(err => {
          console.error("Failed to send Razorpay Meta CAPI Purchase event:", err.message);
        });
      } catch (smsErr) {
        console.error("Error initiating Razorpay order/payment confirmation SMS:", smsErr.message);
      }

      res.status(200).json({
        success: true,
        message: 'Payment verified successfully',
        metaEventId: getOrderMetaEventId(order),
        order
      });
    } else {
      if (razorpay_order_id) {
        try {
          const failedOrder = await Order.findOne({ razorpayOrderId: razorpay_order_id });
          if (failedOrder) {
            failedOrder.paymentStatus = 'Failed';
            await failedOrder.save();
            const user = await User.findById(failedOrder.user);
            const address = await Saveaddress.findById(failedOrder.deliveryAddress);
            const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
            if (recipientPhone) {
              sendPaymentPendingFailedSMS(recipientPhone, failedOrder._id.toString()).catch(err => {
                console.error("Failed to send payment failed SMS on verification failure:", err.message);
              });
            }
          }
        } catch (err) {
          console.error("Error updating failed payment order:", err.message);
        }
      }
      res.status(400);
      throw new Error('Payment verification failed');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Cancel a pending Razorpay order (when user closes popup)
// @route   POST /api/payment/razorpay/cancel-pending
// @access  Private
export const cancelPendingRazorpayOrder = async (req, res, next) => {
  try {
    const { razorpay_order_id } = req.body;

    if (!razorpay_order_id) {
      res.status(400);
      throw new Error('razorpay_order_id is required');
    }

    // Find the order that is still pending
    const order = await Order.findOne({ 
      razorpayOrderId: razorpay_order_id,
      paymentStatus: 'Pending',
      user: req.user.id
    });

    if (!order) {
      res.status(404);
      throw new Error('Pending order not found');
    }

    // Send Payment Pending/Failed SMS before removing
    try {
      const user = await User.findById(order.user);
      const address = await Saveaddress.findById(order.deliveryAddress);
      const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
      if (recipientPhone) {
        sendPaymentPendingFailedSMS(recipientPhone, order._id.toString()).catch(err => {
          console.error("Failed to send payment pending/failed SMS on cancel-pending:", err.message);
        });
      }
    } catch (smsErr) {
      console.error("Error initiating payment pending/failed SMS on cancel-pending:", smsErr.message);
    }

    // Delete the order from database
    await Order.findByIdAndDelete(order._id);

    res.status(200).json({
      success: true,
      message: 'Pending order deleted successfully from database',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Explicitly handle failed payment from client / frontend
// @route   POST /api/payment/razorpay/failed
// @access  Private
export const handlePaymentFailed = async (req, res, next) => {
  try {
    const { razorpay_order_id, orderId, reason } = req.body;
    let order = null;
    if (razorpay_order_id) {
      order = await Order.findOne({ razorpayOrderId: razorpay_order_id });
    }
    if (!order && orderId) {
      order = await Order.findById(orderId);
    }

    if (order) {
      order.paymentStatus = 'Failed';
      await order.save();

      const user = await User.findById(order.user);
      const address = await Saveaddress.findById(order.deliveryAddress);
      const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
      if (recipientPhone) {
        sendPaymentPendingFailedSMS(recipientPhone, order._id.toString()).catch(err => {
          console.error("Failed to send payment pending/failed SMS:", err.message);
        });
      }
    }

    res.status(200).json({
      success: true,
      message: 'Payment failure recorded and notification sent',
      order
    });
  } catch (error) {
    next(error);
  }
};


// @desc    Create a COD order with upfront payment (Razorpay)
// @route   POST /api/payment/cod-upfront/create
// @access  Private
export const createCODUpfrontOrder = async (req, res, next) => {
  try {
    const { amount, deliveryAddressId, items, couponCode, discountAmount, upfrontAmount, deliveryFee } = req.body;

    if (!amount || !upfrontAmount || !deliveryAddressId || !items || items.length === 0) {
      res.status(400);
      throw new Error('Amount, upfrontAmount, delivery address, and items are required');
    }

    // Validate stock, notify status, and Buy 2 Get 1 Free items
    let enriched;
    try {
      enriched = await validateAndEnrichOrderItems(items, req.user.id);
    } catch (validationErr) {
      res.status(validationErr.statusCode || 400);
      throw validationErr;
    }

    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });

    const options = {
      amount: upfrontAmount * 100, // upfront amount in paise
      currency: "INR",
      receipt: `receipt_cod_${Date.now()}`
    };

    const razorpayOrder = await instance.orders.create(options);

    const order = new Order({
      user: req.user.id,
      userName: req.user.name,
      userEmail: req.user.email,
      deliveryAddress: deliveryAddressId,
      amount,
      items: enriched.enrichedItems,
      couponCode: couponCode || null,
      discountAmount: discountAmount || 0,
      totalFreeItems: enriched.totalFreeItems,
      bogoDiscountAmount: enriched.bogoDiscountAmount,
      deliveryFee: deliveryFee || 0,
      paymentMethod: 'PART_COD',
      paymentStatus: 'Pending',
      upfrontAmount: upfrontAmount,
      upfrontPaymentStatus: 'Pending',
      razorpayOrderId: razorpayOrder.id,
      isDeliveryFeeRefundable: false,
      isCodUpfront: true,
      paidAmount: 0,
      balanceAmount: amount - upfrontAmount,
      shiprocketCodAmount: amount - upfrontAmount,
      metaTracking: extractMetaTrackingFromRequest(req),
    });
    
    await order.save();

    res.status(200).json({
      success: true,
      order: razorpayOrder,
    });
  } catch (error) {
    console.error("COD Upfront Razorpay Error:", error);
    next(error);
  }
};

// @desc    Verify COD Upfront payment
// @route   POST /api/payment/cod-upfront/verify
// @access  Private
export const verifyCODUpfrontPayment = async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body.toString())
      .digest('hex');

    const isAuthentic = expectedSignature === razorpay_signature;

    if (isAuthentic) {
      const order = await Order.findOne({ razorpayOrderId: razorpay_order_id }).populate('items.product');
      
      if (!order) {
        res.status(404);
        throw new Error('Order not found in database');
      }

      order.upfrontPaymentStatus = 'Paid';
      order.razorpayPaymentId = razorpay_payment_id;
      order.paidAmount = order.upfrontAmount;
      await order.save();

      // Push to Shiprocket as COD for the remaining amount
      try {
        const user = await User.findById(order.user);
        const address = await Saveaddress.findById(order.deliveryAddress);
        if (user && address) {
          // Send to shiprocket as COD
          const shiprocketResponse = await createShiprocketOrder(order, user, address, 'COD');
          if (shiprocketResponse && shiprocketResponse.order_id) {
            order.shiprocketOrderId = shiprocketResponse.order_id.toString();
            order.shiprocketShipmentId = shiprocketResponse.shipment_id.toString();
            await order.save();
          }
        }
      } catch (shiprocketErr) {
        console.error("Failed to push to Shiprocket (COD Upfront):", shiprocketErr);
      }

      // Send Order & Payment Confirmation SMS + Meta CAPI Purchase
      try {
        const user = await User.findById(order.user);
        const address = await Saveaddress.findById(order.deliveryAddress);
        const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
        if (recipientPhone) {
          sendOrderConfirmationSMS(recipientPhone, order._id.toString()).catch(err => {
            console.error("Failed to send COD Upfront order confirmation SMS:", err.message);
          });
          sendPaymentConfirmationSMS(recipientPhone, order._id.toString()).catch(err => {
            console.error("Failed to send COD Upfront payment confirmation SMS:", err.message);
          });
        }
        sendOrderPurchaseEvent(order, { user, address, req }).catch(err => {
          console.error("Failed to send COD Upfront Meta CAPI Purchase event:", err.message);
        });
      } catch (smsErr) {
        console.error("Error initiating COD Upfront order/payment confirmation SMS:", smsErr.message);
      }

      res.status(200).json({
        success: true,
        message: 'COD Upfront Payment verified successfully',
        metaEventId: getOrderMetaEventId(order),
        order
      });
    } else {
      res.status(400);
      throw new Error('Payment verification failed');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new COD order
// @route   POST /api/payment/cod
// @access  Private
export const createCODOrder = async (req, res, next) => {
  try {
    console.log("RECEIVED PAYLOAD:", req.body);
    const { amount, deliveryAddressId, items, couponCode, discountAmount, deliveryFee } = req.body;

    if (!amount || !deliveryAddressId || !items || items.length === 0) {
      res.status(400);
      throw new Error('Amount, delivery address, and items are required');
    }

    // Validate stock, notify status, and Buy 2 Get 1 Free items
    let enriched;
    try {
      enriched = await validateAndEnrichOrderItems(items, req.user.id);
    } catch (validationErr) {
      res.status(validationErr.statusCode || 400);
      throw validationErr;
    }

    const order = new Order({
      user: req.user.id,
      userName: req.user.name,
      userEmail: req.user.email,
      deliveryAddress: deliveryAddressId,
      amount,
      items: enriched.enrichedItems,
      couponCode: couponCode || null,
      discountAmount: discountAmount || 0,
      totalFreeItems: enriched.totalFreeItems,
      bogoDiscountAmount: enriched.bogoDiscountAmount,
      deliveryFee: deliveryFee || 0,
      isDeliveryFeeRefundable: false, // Non-refundable for COD
      paymentMethod: 'COD',
      paymentStatus: 'Pending', // Will remain pending until delivered
      metaTracking: extractMetaTrackingFromRequest(req),
    });
    
    await order.save();

    // Push to Shiprocket
    try {
      const user = await User.findById(req.user.id);
      const address = await Saveaddress.findById(deliveryAddressId);
      await order.populate('items.product');
      if (user && address) {
        const shiprocketResponse = await createShiprocketOrder(order, user, address, 'COD');
        if (shiprocketResponse && shiprocketResponse.order_id) {
          order.shiprocketOrderId = shiprocketResponse.order_id.toString();
          order.shiprocketShipmentId = shiprocketResponse.shipment_id.toString();
          await order.save();
        }
      }
    } catch (shiprocketErr) {
      console.error("Failed to push to Shiprocket (COD):", shiprocketErr);
    }

    // Send Order Confirmation SMS + Meta CAPI Purchase
    try {
      const user = await User.findById(req.user.id);
      const address = await Saveaddress.findById(deliveryAddressId);
      const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
      if (recipientPhone) {
        sendOrderConfirmationSMS(recipientPhone, order._id.toString()).catch(err => {
          console.error("Failed to send COD order confirmation SMS:", err.message);
        });
      }
      sendOrderPurchaseEvent(order, { user, address, req }).catch(err => {
        console.error("Failed to send COD Meta CAPI Purchase event:", err.message);
      });
    } catch (smsErr) {
      console.error("Error initiating COD order confirmation SMS:", smsErr.message);
    }

    res.status(201).json({
      success: true,
      message: 'COD order placed successfully',
      metaEventId: getOrderMetaEventId(order),
      order,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user's orders
// @route   GET /api/payment/myorders
// @access  Private
export const getUserOrders = async (req, res, next) => {
  try {
    const orders = await Order.find({ user: req.user.id })
      .populate('deliveryAddress')
      .populate('items.product')
      .sort({ createdAt: -1 });
    
    res.status(200).json({
      success: true,
      orders
    });
  } catch (error) {
    next(error);
  }
};

// ---- SAVE PAYMENT METHOD LOGIC ----

// @desc    Save a new payment method (UPI or Bank)
// @route   POST /api/payment/save-method
// @access  Private
export const savePaymentMethod = async (req, res, next) => {
  try {
    const { 
      type, 
      upiId, 
      displayName, 
      accountHolderName, 
      bankName, 
      accountNumber, 
      ifscCode,
      isDefault 
    } = req.body;

    if (!['UPI', 'BANK_ACCOUNT'].includes(type)) {
      console.log('Invalid type received:', type);
      res.status(400);
      throw new Error('Invalid payment method type');
    }

    console.log('User ID from token:', req.user.id);
    const user = await User.findById(req.user.id);

    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    // Unset current defaults if this new one is default
    if (isDefault) {
      user.savedPaymentMethods.forEach(method => {
        method.isDefault = false;
      });
    }

    const newMethod = {
      type,
      upiId,
      displayName,
      accountHolderName,
      bankName,
      accountNumber,
      ifscCode,
      isDefault: isDefault || false
    };

    user.savedPaymentMethods.push(newMethod);
    console.log('Pushing new method:', newMethod);
    const savedUser = await user.save();
    console.log('Saved user methods length:', savedUser.savedPaymentMethods.length);

    res.status(201).json({
      success: true,
      message: 'Payment method saved successfully',
      savedPaymentMethods: user.savedPaymentMethods
    });

  } catch (error) {
    next(error);
  }
};

// @desc    Get user's saved payment methods
// @route   GET /api/payment/saved-methods
// @access  Private
export const getSavedPaymentMethods = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    
    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    res.status(200).json({
      success: true,
      savedPaymentMethods: user.savedPaymentMethods
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a saved payment method
// @route   DELETE /api/payment/save-method/:methodId
// @access  Private
export const deletePaymentMethod = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    
    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    // Filter out the method to delete
    user.savedPaymentMethods = user.savedPaymentMethods.filter(
      (method) => method._id.toString() !== req.params.methodId
    );

    user.markModified('savedPaymentMethods');
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Payment method deleted',
      savedPaymentMethods: user.savedPaymentMethods
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a saved payment method
// @route   PUT /api/payment/save-method/:methodId
// @access  Private
export const updatePaymentMethod = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    
    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    const methodIndex = user.savedPaymentMethods.findIndex(
      (method) => method._id.toString() === req.params.methodId
    );

    if (methodIndex === -1) {
      res.status(404);
      throw new Error('Payment method not found');
    }

    // Update fields if provided
    const updates = req.body;
    
    // If setting as default, remove default from others
    if (updates.isDefault) {
      user.savedPaymentMethods.forEach(method => method.isDefault = false);
    }

    // Apply updates to the specific method
    Object.keys(updates).forEach(key => {
      user.savedPaymentMethods[methodIndex][key] = updates[key];
    });

    user.markModified('savedPaymentMethods');
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Payment method updated',
      savedPaymentMethods: user.savedPaymentMethods
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Track order
// @route   GET /api/order/track/:id
// @access  Private
export const trackOrder = async (req, res, next) => {
  try {
    const orderId = req.params.id;
    const order = await Order.findById(orderId);

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    if (!order.shiprocketShipmentId) {
      res.status(400);
      throw new Error('Tracking ID not generated for this order yet');
    }

    // Call shiprocket service to get tracking info
    const trackingData = await trackShiprocketOrder(order.shiprocketShipmentId);

    res.status(200).json({
      success: true,
      message: 'Order tracking details fetched successfully',
      trackingData
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Cancel order
// @route   POST /api/order/cancel/:id
// @access  Private
export const cancelOrder = async (req, res, next) => {
  try {
    const orderId = req.params.id;
    const order = await Order.findById(orderId);

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    if (order.orderStatus === 'Cancelled') {
      res.status(400);
      throw new Error('Order is already cancelled');
    }

    // Attempt to cancel on Shiprocket if ID exists
    if (order.shiprocketOrderId) {
      try {
        await cancelShiprocketOrder([Number(order.shiprocketOrderId)]);
      } catch (shiprocketErr) {
        console.error("Warning: Shiprocket cancellation failed or already cancelled:", shiprocketErr);
        // We continue to cancel the order in our database even if Shiprocket fails
        // as Shiprocket might have already cancelled it or it's in a non-cancellable state.
      }
    }

    order.orderStatus = 'Cancelled';
    await order.save();

    // Send Order Cancelled SMS
    try {
      const user = await User.findById(order.user);
      const address = await Saveaddress.findById(order.deliveryAddress);
      const recipientPhone = address?.phoneNumber || user?.phoneNumber || req.user?.phoneNumber;
      if (recipientPhone) {
        sendOrderCancelledSMS(recipientPhone, order._id.toString()).catch(err => {
          console.error("Failed to send order cancelled SMS:", err.message);
        });
      }
    } catch (smsErr) {
      console.error("Error initiating order cancelled SMS:", smsErr.message);
    }

    res.status(200).json({
      success: true,
      message: 'Order cancelled successfully',
      order
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a subscription order (Razorpay)
// @route   POST /api/payment/subscription/create
// @access  Private
export const createSubscriptionOrder = async (req, res, next) => {
  try {
    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });

    const Setting = (await import('../models/Setting.js')).default;
    const settings = await Setting.findOne();
    const amountToCharge = settings ? settings.subscriptionAmount : 149;

    const options = {
      amount: amountToCharge * 100, // Dynamic amount in paise from admin settings
      currency: "INR",
      receipt: `receipt_sub_${req.user.id}_${Date.now()}`,
      notes: {
        user_id: req.user.id,
        type: 'subscription'
      }
    };

    const razorpayOrder = await instance.orders.create(options);

    res.status(200).json({
      success: true,
      order: razorpayOrder,
    });
  } catch (error) {
    console.error("Razorpay Subscription Error:", error);
    next(error);
  }
};

// @desc    Verify Razorpay subscription payment
// @route   POST /api/payment/subscription/verify
// @access  Private
export const verifySubscriptionPayment = async (req, res, next) => {
  try {
    const { 
      razorpay_order_id, 
      razorpay_payment_id, 
      razorpay_signature,
      payment_id,
      order_id,
      signature 
    } = req.body;

    const paymentId = razorpay_payment_id || payment_id;
    const orderId = razorpay_order_id || order_id;
    const sig = razorpay_signature || signature;

    const user = await User.findById(req.user.id);
    if (!user) {
      res.status(404);
      throw new Error('User not found in database');
    }

    let isValid = false;

    // Check 1: Standard Razorpay HMAC signature verification
    if (orderId && paymentId && sig) {
      const body = orderId + "|" + paymentId;
      const expectedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(body.toString())
        .digest('hex');

      if (expectedSignature === sig) {
        isValid = true;
      }
    }

    // Check 2: Direct Razorpay API verification fallback (e.g. mobile orderless checkout)
    if (!isValid && paymentId) {
      try {
        const instance = new Razorpay({
          key_id: process.env.RAZORPAY_KEY_ID,
          key_secret: process.env.RAZORPAY_KEY_SECRET,
        });

        const payment = await instance.payments.fetch(paymentId);

        if (isKreatoHubEntity(payment)) {
          console.warn(`⚠️ Rejected KreatoHub payment ${paymentId} in Kosmico subscription verification.`);
        } else if (payment && (payment.status === 'captured' || payment.status === 'authorized')) {
          const alreadyClaimed = await User.findOne({
            subscriptionPaymentId: paymentId,
            _id: { $ne: user._id }
          });

          if (!alreadyClaimed) {
            isValid = true;
          } else {
            res.status(400);
            throw new Error('This payment has already been claimed by another user account');
          }
        }
      } catch (fetchErr) {
        console.error("Razorpay API direct fetch error during subscription verify:", fetchErr.message || fetchErr);
      }
    }

    if (isValid) {
      user.isSubscribed = true;
      user.subscriptionActivatedAt = new Date();
      user.subscriptionPaymentId = paymentId;
      user.subscriptionDetails = {
        orderId: orderId || '',
        paymentId: paymentId,
        signature: sig || '',
        subscribedAt: new Date()
      };
      await user.save();

      const subStatus = await user.checkSubscriptionValidity();

      res.status(200).json({
        success: true,
        isSubscribed: true,
        subscriptionDaysLeft: subStatus.daysLeft,
        message: 'Subscription payment verified successfully, features unlocked.',
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          phoneNumber: user.phoneNumber,
          isSubscribed: true,
          subscriptionDaysLeft: subStatus.daysLeft,
          subscriptionDetails: user.subscriptionDetails
        }
      });
    } else {
      res.status(400);
      throw new Error('Payment verification failed');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Razorpay Webhook for Refund Events
// @route   POST /api/payment/razorpay/webhook
// @access  Public
export const razorpayWebhook = async (req, res, next) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (secret) {
      const signature = req.headers['x-razorpay-signature'];
      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(JSON.stringify(req.body))
        .digest('hex');

      if (signature !== expectedSignature) {
        return res.status(400).json({ success: false, message: 'Invalid signature' });
      }
    }

    const event = req.body.event;
    const payload = req.body.payload;

    if (isKreatoHubWebhookPayload(payload)) {
      const paymentId = payload?.payment?.entity?.id || payload?.refund?.entity?.payment_id || '';
      console.log(`ℹ️ Webhook: Ignoring KreatoHub event (${event}${paymentId ? `, payment ${paymentId}` : ''}).`);
      return res.status(200).json({ success: true, ignored: true });
    }

    if (event === 'payment.captured') {
      const paymentEntity = payload.payment.entity;
      const paymentId = paymentEntity.id;
      const orderId = paymentEntity.order_id;
      const notes = paymentEntity.notes || {};
      const email = (paymentEntity.email || '').trim().toLowerCase();
      const contact = (paymentEntity.contact || '').trim();

      // If this payment is for an e-commerce Product Order, DO NOT activate subscription!
      if (orderId) {
        const productOrder = await Order.findOne({ razorpayOrderId: orderId });
        if (productOrder) {
          if (productOrder.paymentStatus !== 'Paid') {
            productOrder.paymentStatus = 'Paid';
            productOrder.razorpayPaymentId = paymentId;
            await productOrder.save();
          }

          // Send payment confirmation SMS + Meta CAPI Purchase fallback
          try {
            const user = await User.findById(productOrder.user);
            const address = await Saveaddress.findById(productOrder.deliveryAddress);
            const recipientPhone = address?.phoneNumber || user?.phoneNumber || contact;
            if (recipientPhone) {
              sendPaymentConfirmationSMS(recipientPhone, productOrder._id.toString()).catch(err => {
                console.error("Failed to send webhook product order payment confirmation SMS:", err.message);
              });
            }
            if (!productOrder.metaPurchaseSent) {
              sendOrderPurchaseEvent(productOrder, { user, address }).catch(err => {
                console.error("Failed to send webhook Meta CAPI Purchase event:", err.message);
              });
            }
          } catch (smsErr) {
            console.error("Error initiating webhook product order payment confirmation SMS:", smsErr.message);
          }

          console.log(`ℹ️ Webhook: Payment ${paymentId} is for product order ${productOrder._id}. Skipping subscription activation.`);
          return res.status(200).json({ success: true });
        }
      }

      const isSubNotes = Object.values(notes).some(val => 
        typeof val === 'string' && (val.toLowerCase().includes('subscription') || val.toLowerCase().includes('premium'))
      );
      const isSubDesc = typeof paymentEntity.description === 'string' && 
        (paymentEntity.description.toLowerCase().includes('subscription') || paymentEntity.description.toLowerCase().includes('premium'));

      const isSubscriptionPayment = isSubNotes || isSubDesc || notes.type === 'subscription';

      if (isSubscriptionPayment) {
        if (orderId && !notes.user_id && await isKreatoHubOrderById(orderId)) {
          console.log(`ℹ️ Webhook: Ignoring KreatoHub order ${orderId} (payment ${paymentId}) detected via Razorpay order lookup.`);
          return res.status(200).json({ success: true, ignored: true });
        }

        let user = null;

        if (orderId) {
          user = await User.findOne({ 'subscriptionDetails.orderId': orderId });
        }
        if (!user && notes.user_id) {
          user = await User.findById(notes.user_id);
        }
        if (!user && email) {
          user = await User.findOne({ email });
        }
        if (!user && contact) {
          const rawContact = contact.replace(/\D/g, '');
          const phone10 = rawContact.length >= 10 ? rawContact.slice(-10) : rawContact;
          const phoneVariants = [
            contact,
            rawContact,
            phone10,
            `+91${phone10}`,
            `91${phone10}`,
            `0${phone10}`
          ];
          user = await User.findOne({ phoneNumber: { $in: phoneVariants } });
        }

        if (user) {
          user.isSubscribed = true;
          user.subscriptionActivatedAt = new Date();
          user.subscriptionPaymentId = paymentId;
          user.subscriptionDetails = {
            orderId: orderId || '',
            paymentId: paymentId,
            signature: '',
            subscribedAt: new Date()
          };
          await user.save();
          console.log(`✅ Webhook: Subscription activated for user ${user._id} (${user.email || user.phoneNumber}) via payment ${paymentId}`);
        }
      }
    }

    if (event === 'refund.created' || event === 'refund.processed') {
      const refundEntity = payload.refund.entity;
      const paymentId = refundEntity.payment_id;
      const refundAmount = refundEntity.amount / 100;
      const refundId = refundEntity.id;
      const status = event === 'refund.processed' ? 'Refunded' : 'Pending';

      // Import RefundRequest here to avoid circular dependencies if any
      const RefundRequest = (await import('../models/RefundRequest.js')).default;

      const order = await Order.findOne({ razorpayPaymentId: paymentId });
      if (order) {
        // Update order status if it's fully refunded
        order.orderStatus = 'Cancelled';
        order.refundId = refundId;
        order.refundAmount = refundAmount;
        await order.save();

        // Send Order Cancelled SMS and Refund Update SMS
        try {
          const user = await User.findById(order.user);
          const address = await Saveaddress.findById(order.deliveryAddress);
          const recipientPhone = address?.phoneNumber || user?.phoneNumber;
          if (recipientPhone) {
            sendOrderCancelledSMS(recipientPhone, order._id.toString()).catch(err => {
              console.error("Failed to send webhook order cancelled SMS:", err.message);
            });
            sendRefundUpdateSMS(recipientPhone, order._id.toString()).catch(err => {
              console.error("Failed to send webhook refund update SMS:", err.message);
            });
          }
        } catch (smsErr) {
          console.error("Error initiating webhook order cancelled / refund update SMS:", smsErr.message);
        }

        // Check if RefundRequest exists
        const existingRefund = await RefundRequest.findOne({ order: order._id });
        if (existingRefund) {
          existingRefund.status = status;
          existingRefund.refundAmount = refundAmount;
          existingRefund.refundTransactionId = refundId;
          await existingRefund.save();
        } else {
          // Create new refund request so it shows in app natively
          await RefundRequest.create({
            user: order.user,
            order: order._id,
            reason: 'Initiated via Razorpay Dashboard',
            status: status,
            refundAmount: refundAmount,
            refundTransactionId: refundId
          });
        }
      } else if (event === 'refund.processed') {
        const subUser = await User.findOne({ subscriptionPaymentId: paymentId });
        if (subUser) {
          subUser.isSubscribed = false;
          await subUser.save();
          console.log(`✅ Webhook: Subscription revoked for user ${subUser._id} due to refund`);
        }
      }
    }

    if (event === 'payment.failed') {
      const paymentEntity = payload.payment?.entity || {};
      const orderId = paymentEntity.order_id;
      if (orderId) {
        const order = await Order.findOne({ razorpayOrderId: orderId });
        if (order) {
          order.paymentStatus = 'Failed';
          await order.save();

          try {
            const user = await User.findById(order.user);
            const address = await Saveaddress.findById(order.deliveryAddress);
            const recipientPhone = address?.phoneNumber || user?.phoneNumber || paymentEntity.contact;
            if (recipientPhone) {
              sendPaymentPendingFailedSMS(recipientPhone, order._id.toString()).catch(err => {
                console.error("Failed to send webhook payment failed SMS:", err.message);
              });
            }
          } catch (smsErr) {
            console.error("Error initiating webhook payment failed SMS:", smsErr.message);
          }
        }
      }
    }

    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Razorpay Webhook Error:', error);
    res.status(500).json({ success: false });
  }
};
