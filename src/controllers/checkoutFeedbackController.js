import jwt from 'jsonwebtoken';
import CheckoutExitFeedback from '../models/CheckoutExitFeedback.js';
import User from '../models/User.js';

export const CHECKOUT_EXIT_REASONS = [
  'I prefer not to provide my mobile number',
  'I need to add or modify items in my cart',
  'Found a better deal elsewhere',
  'I changed my mind',
  'Technical issues with the website',
  'Others',
];

/**
 * Resolve optional user from Bearer token without blocking guest submissions.
 */
const resolveOptionalUser = async (req) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1]?.trim();
      if (token) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?.id) {
          return await User.findById(decoded.id).select('name email phoneNumber').lean();
        }
      }
    }
  } catch (e) {
    // Ignore invalid/expired token for optional feedback capture
  }
  return null;
};

// @desc    Get checkout exit / payment cancel popup configuration & reasons
// @route   GET /api/checkout-feedback/reasons
// @access  Public
export const getCheckoutExitReasons = async (req, res) => {
  res.json({
    success: true,
    title: 'Sorry To See You Go..',
    urgencyText: 'Products in huge demand might run Out of Stock',
    question: 'What stopped you from completing your purchase?',
    reasons: CHECKOUT_EXIT_REASONS,
    allowOtherText: true,
    otherPlaceholder: 'Others (please specify)',
    skipButtonText: 'Skip and exit',
  });
};

// @desc    Submit checkout exit / payment cancel / order cancel feedback
// @route   POST /api/checkout-feedback
// @access  Public (Optional Auth)
export const submitCheckoutFeedback = async (req, res, next) => {
  try {
    const {
      reasons,
      otherReason,
      eventType = 'CHECKOUT_EXIT',
      orderId,
      razorpayOrderId,
      cartAmount,
      items,
      skipped,
      source = 'website',
      userName,
      userEmail,
      phoneNumber,
    } = req.body;

    const user = req.user || (await resolveOptionalUser(req));

    const cleanReasons = Array.isArray(reasons)
      ? reasons.map((r) => String(r).trim()).filter(Boolean)
      : [];
    const cleanOther = otherReason ? String(otherReason).trim() : '';
    const isSkipped =
      skipped !== undefined
        ? Boolean(skipped)
        : cleanReasons.length === 0 && !cleanOther;

    const feedback = await CheckoutExitFeedback.create({
      user: user?._id || null,
      userName: userName || user?.name || '',
      userEmail: userEmail || user?.email || '',
      phoneNumber: phoneNumber || user?.phoneNumber || '',
      orderId: orderId || null,
      razorpayOrderId: razorpayOrderId || '',
      eventType: ['CHECKOUT_EXIT', 'PAYMENT_CANCELLED', 'ORDER_CANCELLED'].includes(eventType)
        ? eventType
        : 'CHECKOUT_EXIT',
      reasons: cleanReasons,
      otherReason: cleanOther,
      cartAmount: Number(cartAmount) || 0,
      items: Array.isArray(items) ? items : [],
      skipped: isSkipped,
      source: source === 'app' ? 'app' : 'website',
    });

    res.status(201).json({
      success: true,
      message: 'Feedback recorded successfully',
      feedback,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all checkout exit feedbacks & reason summary (Admin)
// @route   GET /api/admin/checkout-feedback
// @access  Private/Admin
export const getAdminCheckoutFeedbacks = async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 20));
    const { eventType } = req.query;

    const query = {};
    if (eventType) {
      query.eventType = eventType;
    }

    const [total, feedbacks, reasonStats] = await Promise.all([
      CheckoutExitFeedback.countDocuments(query),
      CheckoutExitFeedback.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CheckoutExitFeedback.aggregate([
        { $match: query },
        { $unwind: '$reasons' },
        { $group: { _id: '$reasons', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    res.json({
      success: true,
      feedbacks,
      reasonStats: reasonStats.map((r) => ({ reason: r._id, count: r.count })),
      meta: {
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    next(error);
  }
};
