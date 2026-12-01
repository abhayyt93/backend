import User from '../models/User.js';
import Admin from '../models/Admin.js';
import Order from '../models/Order.js';
import OTP from '../models/OTP.js';
import Notification from '../models/Notification.js';
import Saveaddress from '../models/Saveaddress.js';
import AppConfig from '../models/AppConfig.js';
import { sendLoginOTP, sendOTPEmail, sendAdminForgotPasswordOTP } from '../config/emailService.js';
import jwt from 'jsonwebtoken';
import { isMaintenanceMode, setMaintenanceMode } from '../config/maintenanceState.js';
import { setLatestAppUpdate, latestAppUpdate } from '../config/appUpdateState.js';
import { createShiprocketOrder, cancelShiprocketOrder, trackShiprocketOrder, createShiprocketReturnOrder } from '../services/shiprocketService.js';
import { 
  sendOrderShippedSMS, 
  sendOrderOutForDeliverySMS, 
  sendOrderDeliveredSMS, 
  sendOrderCancelledSMS,
  sendPaymentConfirmationSMS,
  sendPaymentPendingFailedSMS
} from '../config/smsService.js';
import { sendPushNotification, sendMulticastNotification } from '../config/firebase.js';
import Report from '../models/Report.js';
import Post from '../models/Post.js';
import BlockedUser from '../models/BlockedUser.js';
import { cascadeDeleteUserData } from './userController.js';

// Generate JWT token
const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

// @desc    Admin Signup (Step 1) - Send OTP
// @route   POST /api/admin/signup
// @access  Public
export const adminSignup = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400);
      throw new Error('Please enter email and password');
    }

    const userExists = await Admin.findOne({ email });
    if (userExists) {
      res.status(400);
      throw new Error('Admin already exists with this email');
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    await OTP.findOneAndUpdate(
      { email, purpose: 'admin_register' },
      {
        otp,
        password,
        purpose: 'admin_register',
        createdAt: Date.now(),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    await sendOTPEmail(email, otp);

    res.status(200).json({
      success: true,
      message: 'Signup OTP sent to your email. Please verify.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin Signup Verify (Step 2)
// @route   POST /api/admin/signup-verify
// @access  Public
export const adminSignupVerify = async (req, res, next) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      res.status(400);
      throw new Error('Please enter email and OTP');
    }

    const otpRecord = await OTP.findOne({ email, purpose: 'admin_register' });

    if (!otpRecord || otpRecord.otp !== otp) {
      res.status(400);
      throw new Error('Invalid or expired OTP');
    }

    // Double check user doesn't exist
    const userExists = await Admin.findOne({ email });
    
    if (userExists) {
      await OTP.deleteOne({ _id: otpRecord._id });
      res.status(400);
      throw new Error('Admin already exists with this email');
    }

    const admin = await Admin.create({
      name: 'Admin',
      email,
      password: otpRecord.password
    });

    await OTP.deleteOne({ _id: otpRecord._id });

    res.status(201).json({
      success: true,
      message: 'Admin account created successfully. Please login.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin login
// @route   POST /api/admin/login
// @access  Public
export const adminLogin = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400);
      throw new Error('Please enter email and password');
    }

    const admin = await Admin.findOne({ email });

    if (admin && (await admin.matchPassword(password))) {
      res.json({
        success: true,
        user: {
          _id: admin._id,
          name: admin.name,
          email: admin.email,
          isAdmin: true,
          token: generateToken(admin._id),
        },
        message: 'Admin login successful!'
      });
    } else {
      res.status(401);
      throw new Error('Invalid email, password, or not an Admin');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Get all dashboard data (Master API)
// @route   GET /api/admin/dashboard
// @access  Private/Admin
export const getDashboardData = async (req, res, next) => {
  try {
    // 1. Fetch all users using lean() for high performance & minimal RAM (exclude heavy dailyActivities)
    const usersData = await User.find({})
      .select('-password -otp -otpExpires -dailyActivities')
      .sort({ createdAt: -1 })
      .lean();
    const thirtyDaysInMillis = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const users = usersData.map(userData => {
      let isSubscribed = Boolean(userData.isSubscribed);
      let subscriptionDaysLeft = 0;

      if (isSubscribed && userData.subscriptionActivatedAt) {
        const diff = now - new Date(userData.subscriptionActivatedAt).getTime();
        if (diff > thirtyDaysInMillis) {
          isSubscribed = false;
        } else {
          subscriptionDaysLeft = Math.ceil((thirtyDaysInMillis - diff) / (1000 * 60 * 60 * 24));
        }
      }

      return {
        ...userData,
        id: userData._id,
        _id: userData._id,
        isAdmin: Boolean(userData.isAdmin),
        phone: userData.phoneNumber || '',
        phoneNumber: userData.phoneNumber || '',
        isSubscribed,
        subscriptionDaysLeft,
        trialUsage: {
          plate_scan: Math.max(0, 2 - (userData.trialUsage?.plate_scan || 0)),
          bp_scan: Math.max(0, 2 - (userData.trialUsage?.bp_scan || 0)),
          community_post: Math.max(0, 2 - (userData.trialUsage?.community_post || 0)),
          smartwatch_connect: Math.max(0, 2 - (userData.trialUsage?.smartwatch_connect || 0))
        }
      };
    });

    // 2. Fetch all orders with user and address info (lean)
    const orders = await Order.find({})
      .populate('user', 'name email phoneNumber')
      .populate('deliveryAddress')
      .sort({ createdAt: -1 })
      .lean();

    // 3. Fetch recent notifications (lean) & total count to prevent 68k+ record freeze
    const totalNotifications = await Notification.countDocuments();
    const notifications = await Notification.find({})
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    // 4. Fetch all saved addresses (lean)
    const addresses = await Saveaddress.find({}).populate('user', 'name email').sort({ createdAt: -1 }).lean();

    // 5. Calculate statistics
    const totalUsers = users.length;
    const totalOrders = orders.length;
    let totalRevenue = 0;

    let ordersToday = 0;
    let ordersYesterday = 0;
    let revenueToday = 0;
    let revenueYesterday = 0;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    orders.forEach(order => {
      // Revenue is only counted for Delivered orders
      const isDelivered = order.orderStatus === 'Delivered';
      if (isDelivered) {
        totalRevenue += order.amount;
      }

      const orderDate = new Date(order.createdAt);
      if (orderDate >= today) {
        ordersToday++; // Count all orders placed today
        if (isDelivered) revenueToday += order.amount;
      } else if (orderDate >= yesterday && orderDate < today) {
        ordersYesterday++; // Count all orders placed yesterday
        if (isDelivered) revenueYesterday += order.amount;
      }
    });

    // 6. Send combined response
    res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        totalOrders,
        totalRevenue,
        ordersToday,
        ordersYesterday,
        revenueToday,
        revenueYesterday,
        totalNotifications,
        totalAddresses: addresses.length
      },
      users,
      orders,
      notifications,
      addresses
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a user (with cascading data & media cleanup)
// @route   DELETE /api/admin/users/:id
// @access  Private/Admin
export const deleteUser = async (req, res, next) => {
  try {
    const deleted = await cascadeDeleteUserData(req.params.id);

    if (!deleted) {
      res.status(404);
      throw new Error('User not found');
    }

    res.status(200).json({
      success: true,
      message: 'User and all associated data deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a user (Admin can edit user details and profile picture)
// @route   PUT /api/admin/users/:id
// @access  Private/Admin
export const updateUser = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    if (req.body.name !== undefined) user.name = req.body.name;
    if (req.body.phoneNumber !== undefined) user.phoneNumber = req.body.phoneNumber;
    if (req.body.profilePicture !== undefined) user.profilePicture = req.body.profilePicture;
    if (req.file) {
      const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
      user.profilePicture = `${baseUrl}/uploads/${req.file.filename}`;
    }

    const updatedUser = await user.save();

    res.status(200).json({
      success: true,
      message: 'User updated successfully',
      user: {
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        phoneNumber: updatedUser.phoneNumber,
        profilePicture: updatedUser.profilePicture,
      }
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update order status
// @route   PUT /api/admin/orders/:id/status
// @access  Private/Admin
export const updateOrderStatus = async (req, res, next) => {
  try {
    const { paymentStatus, orderStatus } = req.body;

    const order = await Order.findById(req.params.id);

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    const previousPaymentStatus = order.paymentStatus;
    if (paymentStatus) {
      order.paymentStatus = paymentStatus;
    }

    const previousOrderStatus = order.orderStatus;
    if (orderStatus) {
      order.orderStatus = orderStatus;
    }

    const updatedOrder = await order.save();

    // Trigger SMS notifications based on status change
    try {
      const user = await User.findById(order.user);
      const address = await Saveaddress.findById(order.deliveryAddress);
      const recipientPhone = address?.phoneNumber || user?.phoneNumber;
      const orderIdStr = order._id.toString();

      if (recipientPhone) {
        // Payment status change notifications
        if (paymentStatus && paymentStatus !== previousPaymentStatus) {
          if (paymentStatus === 'Paid') {
            sendPaymentConfirmationSMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send payment confirmation SMS on admin update:", err.message);
            });
          } else if (paymentStatus === 'Failed' || paymentStatus === 'Pending') {
            sendPaymentPendingFailedSMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send payment pending/failed SMS on admin update:", err.message);
            });
          }
        }

        // Order status change notifications
        if (orderStatus && orderStatus !== previousOrderStatus) {
          if (orderStatus === 'Shipped') {
            sendOrderShippedSMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send order shipped SMS:", err.message);
            });
          } else if (orderStatus === 'Out for Delivery') {
            sendOrderOutForDeliverySMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send out for delivery SMS:", err.message);
            });
          } else if (orderStatus === 'Delivered') {
            sendOrderDeliveredSMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send order delivered SMS:", err.message);
            });
          } else if (orderStatus === 'Cancelled') {
            sendOrderCancelledSMS(recipientPhone, orderIdStr).catch(err => {
              console.error("Failed to send order cancelled SMS:", err.message);
            });
          }
        }
      }
    } catch (smsErr) {
      console.error("Error initiating order/payment status SMS:", smsErr.message);
    }

    res.status(200).json({
      success: true,
      message: 'Order status updated',
      order: updatedOrder
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Block or Unblock a user
// @route   PUT /api/admin/users/:id/block
// @access  Private/Admin
export const blockUser = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    user.isBlocked = !user.isBlocked; // Toggle block status
    await user.save();

    res.status(200).json({
      success: true,
      message: `User ${user.isBlocked ? 'blocked' : 'unblocked'} successfully`,
      isBlocked: user.isBlocked
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a notification for a user
// @route   POST /api/admin/notifications
// @access  Private/Admin
export const createNotification = async (req, res, next) => {
  try {
    // Support common aliases for fields (including exact UI labels)
    const user = req.body.user || req.body.userId || req.body.target || req.body.targetAudience || req.body.audience;
    let title = req.body.title || req.body.heading || req.body.subject || req.body.notificationTitle;
    let message = req.body.message || req.body.body || req.body.content || req.body.text || req.body.messageBody;
    const type = req.body.type || 'info';
    const imageUrl = req.body.imageUrl || req.body.image || '';

    // Convert targetAudience 'All Users' or 'Active Only' to 'all' or 'active' if needed
    let targetUser = user;
    if (typeof user === 'string') {
      const lowerUser = user.toLowerCase();
      if (lowerUser.includes('all')) targetUser = 'all';
      else if (lowerUser.includes('active')) targetUser = 'active';
    }

    if (!targetUser || !title || !message) {
      res.status(400);
      throw new Error(`Please provide user, title and message. (Received Data: ${JSON.stringify(req.body)}) - Hint: Check if Content-Type is application/json`);
    }

    if (targetUser === 'all' || targetUser === 'active') {
      const query = targetUser === 'active' ? { isBlocked: false } : {};
      const users = await User.find(query).select('_id fcmToken');

      if (users.length === 0) {
        return res.status(400).json({ success: false, message: 'No users found to send notification' });
      }

      const notifications = users.map(u => ({
        user: u._id,
        title,
        message,
        imageUrl: imageUrl || '',
        data: req.body.data || {},
        type: type || 'info',
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000) // Auto-expire custom admin broadcast after 48 hours
      }));

      await Notification.insertMany(notifications);

      // Dispatch FCM Push Notification to all devices with active tokens
      const tokens = users.map(u => u.fcmToken).filter(Boolean);
      let fcmResult = { sent: false, totalTokens: tokens.length };

      if (tokens.length > 0) {
        const chunkSize = 500;
        let delivered = 0;
        let failed = 0;

        for (let i = 0; i < tokens.length; i += chunkSize) {
          const chunk = tokens.slice(i, i + chunkSize);
          const chunkRes = await sendMulticastNotification({
            tokens: chunk,
            title,
            body: message,
            imageUrl: imageUrl || '',
            data: req.body.data || { type: type || 'info' }
          });
          if (chunkRes.success) {
            delivered += chunkRes.successCount || 0;
            failed += chunkRes.failureCount || 0;
          }
        }
        fcmResult = { sent: true, totalTokens: tokens.length, delivered, failed };
      }

      return res.status(201).json({
        success: true,
        message: `Notification sent to ${users.length} ${targetUser} users successfully`,
        fcm: fcmResult
      });
    }

    // Send to specific user
    const targetUserDoc = await User.findById(targetUser);
    const notification = await Notification.create({
      user: targetUser,
      title,
      message,
      imageUrl: imageUrl || '',
      data: req.body.data || {},
      type: type || 'info',
      expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000)
    });

    let fcmResult = { sent: false, reason: 'Target user has no registered FCM token' };
    if (targetUserDoc && targetUserDoc.fcmToken) {
      fcmResult = await sendPushNotification({
        token: targetUserDoc.fcmToken,
        title,
        body: message,
        imageUrl: imageUrl || '',
        data: req.body.data || { type: type || 'info' }
      });
    }

    res.status(201).json({
      success: true,
      message: 'Notification created successfully',
      notification,
      fcm: fcmResult
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a notification
// @route   DELETE /api/admin/notifications/:id
// @access  Private/Admin
export const deleteNotification = async (req, res, next) => {
  try {
    const notification = await Notification.findByIdAndDelete(req.params.id);

    if (!notification) {
      res.status(404);
      throw new Error('Notification not found');
    }

    res.status(200).json({
      success: true,
      message: 'Notification deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all notifications for admin panel
// @route   GET /api/admin/notifications
// @access  Private/Admin
export const getAdminNotifications = async (req, res, next) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 50;
    const skip = (page - 1) * limit;

    const total = await Notification.countDocuments();
    const notifications = await Notification.find({})
      .populate('user', 'name phoneNumber email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json({
      success: true,
      count: total,
      page,
      pages: Math.ceil(total / limit),
      data: notifications,
      notifications
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all users for admin panel
// @route   GET /api/admin/users
// @access  Private/Admin
export const getAdminUsers = async (req, res, next) => {
  try {
    const usersData = await User.find({})
      .select('-password -otp -otpExpires -dailyActivities')
      .sort({ createdAt: -1 })
      .lean();

    const thirtyDaysInMillis = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    const users = usersData.map(userData => {
      let isSubscribed = Boolean(userData.isSubscribed);
      let subscriptionDaysLeft = 0;

      if (isSubscribed && userData.subscriptionActivatedAt) {
        const diff = now - new Date(userData.subscriptionActivatedAt).getTime();
        if (diff > thirtyDaysInMillis) {
          isSubscribed = false;
        } else {
          subscriptionDaysLeft = Math.ceil((thirtyDaysInMillis - diff) / (1000 * 60 * 60 * 24));
        }
      }

      return {
        ...userData,
        id: userData._id,
        _id: userData._id,
        isAdmin: Boolean(userData.isAdmin),
        phone: userData.phoneNumber || '',
        phoneNumber: userData.phoneNumber || '',
        isSubscribed,
        subscriptionDaysLeft,
        trialUsage: {
          plate_scan: Math.max(0, 2 - (userData.trialUsage?.plate_scan || 0)),
          bp_scan: Math.max(0, 2 - (userData.trialUsage?.bp_scan || 0)),
          community_post: Math.max(0, 2 - (userData.trialUsage?.community_post || 0)),
          smartwatch_connect: Math.max(0, 2 - (userData.trialUsage?.smartwatch_connect || 0))
        }
      };
    });

    res.status(200).json({
      success: true,
      count: users.length,
      data: users,
      users
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all payment/order logs for admin panel
// @route   GET /api/admin/payments
// @access  Private/Admin
export const getAdminPayments = async (req, res, next) => {
  try {
    const orders = await Order.find({})
      .populate('user', 'name email phoneNumber')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: orders.length,
      payments: orders
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin Forgot Password (Send OTP)
// @route   POST /api/admin/forgot-password
// @access  Public
export const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400);
      throw new Error('Please enter your email');
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      res.status(404);
      throw new Error('No admin found with this email');
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    admin.resetPasswordOtp = otp;
    admin.resetPasswordExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
    await admin.save();

    await sendAdminForgotPasswordOTP(email, otp);

    res.status(200).json({
      success: true,
      message: 'OTP sent to your email'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin Verify OTP for Password Reset
// @route   POST /api/admin/verify-otp
// @access  Public
export const verifyOTP = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      res.status(400);
      throw new Error('Please provide email and OTP');
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      res.status(404);
      throw new Error('Admin not found');
    }

    if (!admin.resetPasswordOtp || admin.resetPasswordOtp !== otp) {
      res.status(400);
      throw new Error('Invalid OTP');
    }

    if (admin.resetPasswordExpires < Date.now()) {
      res.status(400);
      throw new Error('OTP has expired');
    }

    res.status(200).json({
      success: true,
      message: 'OTP verified successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Admin Reset Password
// @route   POST /api/admin/reset-password
// @access  Public
export const resetPassword = async (req, res, next) => {
  try {
    const { email, newPassword } = req.body;
    if (!email || !newPassword) {
      res.status(400);
      throw new Error('Please provide email and new password');
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      res.status(404);
      throw new Error('Admin not found');
    }

    admin.password = newPassword;
    admin.resetPasswordOtp = undefined;
    admin.resetPasswordExpires = undefined;
    await admin.save();

    res.status(200).json({
      success: true,
      message: 'Password saved successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle maintenance mode
// @route   PUT /api/admin/maintenance
// @access  Private/Admin
export const toggleMaintenanceMode = async (req, res, next) => {
  try {
    // Check various common field names the frontend might be sending
    let modeStatus = req.body.status;
    if (modeStatus === undefined) modeStatus = req.body.maintenanceMode;
    if (modeStatus === undefined) modeStatus = req.body.isMaintenanceMode;
    if (modeStatus === undefined) modeStatus = req.body.isActive;

    // If it's a string like "true", convert to boolean
    if (typeof modeStatus === 'string') {
      modeStatus = modeStatus.toLowerCase() === 'true';
    }

    if (typeof modeStatus !== 'boolean') {
      res.status(400);
      throw new Error(`Please provide a boolean status. Received body: ${JSON.stringify(req.body)}`);
    }

    setMaintenanceMode(modeStatus);
    res.status(200).json({
      success: true,
      message: `Maintenance mode is now ${modeStatus ? 'ON' : 'OFF'}`,
      isMaintenanceMode: modeStatus
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get maintenance mode status
// @route   GET /api/admin/maintenance
// @access  Private/Admin
export const getMaintenanceMode = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      isMaintenanceMode
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Publish a new app update
// @route   POST /api/admin/updates
// @access  Private/Admin
export const publishAppUpdate = async (req, res, next) => {
  try {
    const { title, version, type, releaseNotes, playStoreUrl, isUpdateAvailable = true } = req.body;

    if (!title || !version) {
      // If title/version are missing, we assume this is just a toggle ON/OFF request
      if (req.body.isUpdateAvailable !== undefined) {
        // Fetch existing config from android (as default)
        const existingConfig = await AppConfig.findOne({ platform: 'android' });
        if (!existingConfig) {
          res.status(404);
          throw new Error('No existing update to toggle');
        }
        
        // Update both platforms to toggle on/off
        await AppConfig.updateMany({}, { is_active: isUpdateAvailable });
        
        // Also update in-memory state
        if (latestAppUpdate) {
          latestAppUpdate.isUpdateAvailable = isUpdateAvailable;
        }

        return res.status(200).json({
          success: true,
          message: `App update is now ${isUpdateAvailable ? 'Active' : 'Inactive'}`,
          update: latestAppUpdate
        });
      }

      res.status(400);
      throw new Error('Title and version are required to publish an update');
    }

    const updateData = {
      isUpdateAvailable,
      title,
      version,
      type: type || 'FEATURE',
      releaseNotes: releaseNotes || '',
      playStoreUrl: playStoreUrl || 'https://play.google.com/store/apps/details?id=com.kosmico.wellness&hl=en',
      publishedAt: new Date()
    };

    // Update in-memory state
    setLatestAppUpdate(updateData);

    // Also update MongoDB AppConfig so it persists and works with the new flow
    const appConfigData = {
      latest_version: version,
      min_required_version: '1.0.0', // default fallback
      force_update: (type === 'MAJOR' || type === 'Critical'),
      is_active: isUpdateAvailable !== false,
      message: releaseNotes || '',
      playstore_url: playStoreUrl || 'https://play.google.com/store/apps/details?id=com.kosmico.wellness&hl=en'
    };

    // Update both platforms since the old flutter admin UI doesn't specify platform
    await AppConfig.findOneAndUpdate({ platform: 'android' }, appConfigData, { new: true, upsert: true, setDefaultsOnInsert: true });
    await AppConfig.findOneAndUpdate({ platform: 'ios' }, appConfigData, { new: true, upsert: true, setDefaultsOnInsert: true });

    res.status(200).json({
      success: true,
      message: `App update v${version} published successfully`,
      update: updateData
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get currently active app update
// @route   GET /api/admin/updates
// @access  Private/Admin
export const getAppUpdate = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      update: latestAppUpdate.isUpdateAvailable ? latestAppUpdate : null
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete/Cancel active app update
// @route   DELETE /api/admin/updates
// @access  Private/Admin
export const deleteAppUpdate = async (req, res, next) => {
  try {
    const clearedUpdate = {
      isUpdateAvailable: false,
      title: "",
      version: "",
      type: "",
      releaseNotes: "",
      playStoreUrl: "",
      publishedAt: null
    };
    setLatestAppUpdate(clearedUpdate);

    // Sync with MongoDB AppConfig to hide the update from users
    await AppConfig.updateMany({}, { is_active: false });

    res.status(200).json({
      success: true,
      message: 'Active app update has been removed successfully'
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// SHIPROCKET ADMIN MANAGEMENT
// ==========================================

// @desc    Push order to Shiprocket
// @route   POST /api/admin/orders/:id/shiprocket/create
// @access  Private/Admin
export const pushOrderToShiprocket = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate('user')
      .populate('deliveryAddress')
      .populate('items.product');

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    if (order.shiprocketOrderId) {
      res.status(400);
      throw new Error('Order already pushed to Shiprocket');
    }

    const shiprocketResponse = await createShiprocketOrder(
      order,
      order.user,
      order.deliveryAddress,
      order.paymentMethod
    );

    order.shiprocketOrderId = shiprocketResponse.order_id;
    order.shiprocketShipmentId = shiprocketResponse.shipment_id;
    order.orderStatus = 'Shipped';
    await order.save();

    // Send Order Shipped SMS
    try {
      const recipientPhone = order.deliveryAddress?.phoneNumber || order.user?.phoneNumber;
      if (recipientPhone) {
        sendOrderShippedSMS(recipientPhone, order._id.toString()).catch(err => {
          console.error("Failed to send order shipped SMS on Shiprocket push:", err.message);
        });
      }
    } catch (smsErr) {
      console.error("Error initiating order shipped SMS on Shiprocket push:", smsErr.message);
    }

    res.status(200).json({
      success: true,
      message: 'Order successfully pushed to Shiprocket',
      shiprocketData: shiprocketResponse,
      order
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Cancel order in Shiprocket
// @route   POST /api/admin/orders/:id/shiprocket/cancel
// @access  Private/Admin
export const cancelOrderInShiprocket = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    if (!order.shiprocketOrderId) {
      res.status(400);
      throw new Error('Order not found in Shiprocket');
    }

    const shiprocketResponse = await cancelShiprocketOrder([order.shiprocketOrderId]);

    order.orderStatus = 'Cancelled';
    await order.save();

    res.status(200).json({
      success: true,
      message: 'Order cancelled in Shiprocket',
      shiprocketData: shiprocketResponse,
      order
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Track order in Shiprocket
// @route   GET /api/admin/orders/:id/shiprocket/track
// @access  Private/Admin
export const trackOrderInShiprocket = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    if (!order.shiprocketShipmentId) {
      res.status(400);
      throw new Error('Shipment ID not found for this order');
    }

    const trackingData = await trackShiprocketOrder(order.shiprocketShipmentId);

    res.status(200).json({
      success: true,
      trackingData
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create Return order in Shiprocket
// @route   POST /api/admin/orders/:id/shiprocket/return
// @access  Private/Admin
export const createReturnInShiprocket = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate('user')
      .populate('deliveryAddress')
      .populate('items.product');

    if (!order) {
      res.status(404);
      throw new Error('Order not found');
    }

    const shiprocketResponse = await createShiprocketReturnOrder(
      req.body, // or specific return details
      order,
      order.user
    );

    res.status(200).json({
      success: true,
      message: 'Return order successfully created in Shiprocket',
      shiprocketData: shiprocketResponse
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user details for admin
// @route   GET /api/admin/users/:id/details
// @access  Private/Admin
export const getUserDetails = async (req, res, next) => {
  try {
    const userId = req.params.id;
    const user = await User.findById(userId).select('-password');

    if (!user) {
      res.status(404);
      throw new Error('User not found');
    }

    const allOrders = await Order.find({ user: userId }).sort({ createdAt: -1 }).populate('items.product');
    const totalOrders = allOrders.length;

    let totalSpend = 0;
    allOrders.forEach(order => {
      if (order.orderStatus !== 'Cancelled') {
        totalSpend += (order.amount || 0);
      }
    });

    const recentOrders = allOrders.slice(0, 5);

    res.status(200).json({
      success: true,
      user,
      shoppingSummary: {
        totalOrders,
        totalSpend
      },
      recentOrders
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all orders for a specific user
// @route   GET /api/admin/users/:id/orders
// @access  Private/Admin
export const getUserOrders = async (req, res, next) => {
  try {
    const userId = req.params.id;
    const orders = await Order.find({ user: userId }).sort({ createdAt: -1 }).populate('items.product');

    res.status(200).json({
      success: true,
      orders
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// APP CONFIG MANAGEMENT
// ==========================================

// @desc    Get App Configs for all platforms
// @route   GET /api/admin/app-config
// @access  Private/Admin
export const getAppConfig = async (req, res, next) => {
  try {
    const configs = await AppConfig.find({});
    res.status(200).json({
      success: true,
      configs
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create or Update App Config for a platform
// @route   PUT /api/admin/app-config
// @access  Private/Admin
export const updateAppConfig = async (req, res, next) => {
  try {
    const { platform, latest_version, min_required_version, force_update, playstore_url, is_active, message } = req.body;

    if (!platform || !latest_version || !min_required_version) {
      res.status(400);
      throw new Error('Platform, latest_version, and min_required_version are required');
    }

    const config = await AppConfig.findOneAndUpdate(
      { platform: platform.toLowerCase() },
      {
        latest_version,
        min_required_version,
        force_update: force_update || false,
        is_active: is_active !== undefined ? is_active : true,
        playstore_url: playstore_url || 'https://play.google.com/store/apps/details?id=com.kosmico.wellness',
        message: message || 'A new version of the app is available. Please update. If you have already updated, you can ignore this message.'
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({
      success: true,
      message: `${platform} App Config updated successfully`,
      config
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete App Config
// @route   DELETE /api/admin/app-config/:platform
// @access  Private/Admin
export const deleteAppConfig = async (req, res, next) => {
  try {
    const { platform } = req.params;

    if (!platform) {
      res.status(400);
      throw new Error('Platform is required');
    }

    const config = await AppConfig.findOneAndDelete({ platform: platform.toLowerCase() });

    if (!config) {
      res.status(404);
      throw new Error('App configuration not found');
    }

    res.status(200).json({
      success: true,
      message: 'App configuration deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};

// @desc    List reported UGC content for admin moderation review (Guideline 1.2)
// @route   GET /api/admin/content-reports
// @access  Private/Admin
export const getContentReports = async (req, res, next) => {
  try {
    const { status } = req.query;
    const filter = status ? { status } : {};

    const reports = await Report.find(filter)
      .populate('reporter_user_id', 'name email phoneNumber')
      .populate('reported_user_id', 'name email phoneNumber isBlocked')
      .sort({ created_at: -1 })
      .lean();

    res.status(200).json({
      success: true,
      count: reports.length,
      reports,
      data: reports,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Review / act on a reported UGC item within 24h (remove content or block user)
// @route   PUT /api/admin/content-reports/:id
// @access  Private/Admin
export const updateContentReportStatus = async (req, res, next) => {
  try {
    const report = await Report.findById(req.params.id);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Report not found' });
    }

    const { status, admin_notes, action } = req.body || {};

    if (action === 'remove_content') {
      if (report.content_type === 'post') {
        await Post.findByIdAndDelete(report.content_id);
      } else if (report.content_type === 'comment') {
        await Post.updateOne(
          { 'comments._id': report.content_id },
          { $pull: { comments: { _id: report.content_id } } }
        );
      }
      report.status = 'removed';
    } else if (action === 'block_user' && report.reported_user_id) {
      await User.findByIdAndUpdate(report.reported_user_id, { isBlocked: true });
      report.status = 'resolved';
    } else if (status) {
      report.status = status;
    }

    if (admin_notes !== undefined) report.admin_notes = admin_notes;
    report.reviewed_at = new Date();
    await report.save();

    res.status(200).json({
      success: true,
      message: 'Content report updated successfully',
      report,
    });
  } catch (error) {
    next(error);
  }
};
