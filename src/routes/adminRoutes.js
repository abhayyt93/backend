import express from 'express';
import { 
  getDashboardData, 
  deleteUser, 
  updateOrderStatus, 
  adminLogin, 
  adminSignup, 
  adminSignupVerify,
  blockUser,
  createNotification,
  deleteNotification,
  forgotPassword,
  verifyOTP,
  resetPassword,
  toggleMaintenanceMode,
  getMaintenanceMode,
  publishAppUpdate,
  pushOrderToShiprocket,
  cancelOrderInShiprocket,
  trackOrderInShiprocket,
  createReturnInShiprocket,
  updateUser,
  getUserDetails,
  getUserOrders,
  getAppUpdate,
  deleteAppUpdate,
  getAppConfig,
  updateAppConfig,
  deleteAppConfig,
  getAdminNotifications,
  getAdminUsers,
  getAdminPayments,
  getContentReports,
  updateContentReportStatus
} from '../controllers/adminController.js';
import { getAdminCoupons, addCoupon, deleteCoupon, updateCoupon, toggleCouponStatus } from '../controllers/couponController.js';
import {
  createBlog,
  deleteAdminBlog,
  getAdminBlogById,
  getAdminBlogs,
  updateAdminBlog
} from '../controllers/blogController.js';
import {
  getAdminLeads,
  exportAdminLeads,
  getLeadById,
  updateAdminLead,
  deleteAdminLead
} from '../controllers/leadController.js';
import {
  getAdminPartners,
  getAdminPartnerStats,
  exportAdminPartners,
  getPartnerById,
  updateAdminPartner,
  deleteAdminPartner
} from '../controllers/partnerController.js';
import {
  getBuy2Get1Setting,
  updateBuy2Get1Setting,
  toggleBuy2Get1Visibility
} from '../controllers/settingController.js';
import { toggleProductBogo } from '../controllers/productController.js';
import { getAdminCheckoutFeedbacks } from '../controllers/checkoutFeedbackController.js';
import { protectAdmin } from '../middleware/adminMiddleware.js';
import { upload } from '../middleware/uploadMiddleware.js';
import { sendWhatsAppTemplateToUser, getWhatsAppTemplates } from '../controllers/whatsappController.js';
import { getAdminSubscriptions, saveAdminSubscriptionPlan } from '../controllers/settingController.js';

const router = express.Router();

// Public Admin routes
router.post('/signup', adminSignup);
router.post('/signup-verify', adminSignupVerify);
router.post('/login', adminLogin);
router.post('/forgot-password', forgotPassword);
router.post('/verify-otp', verifyOTP);
router.post('/reset-password', resetPassword);


// All routes below here are protected by protectAdmin middleware
router.get('/dashboard', protectAdmin, getDashboardData);
router.get('/whatsapp/templates', protectAdmin, getWhatsAppTemplates);
router.post('/whatsapp/send', protectAdmin, sendWhatsAppTemplateToUser);

// Blog management
router.get('/blogs', protectAdmin, getAdminBlogs);
router.post('/blogs', protectAdmin, createBlog);
router.get('/blogs/:id', protectAdmin, getAdminBlogById);
router.put('/blogs/:id', protectAdmin, updateAdminBlog);
router.patch('/blogs/:id', protectAdmin, updateAdminBlog);
router.delete('/blogs/:id', protectAdmin, deleteAdminBlog);

// Users Management
router.get('/users', protectAdmin, getAdminUsers);
router.get('/users/list', protectAdmin, getAdminUsers);
router.get('/user/list', protectAdmin, getAdminUsers);
router.get('/', protectAdmin, getAdminUsers); // Handles /api/users mount
router.get('/list', protectAdmin, getAdminUsers);
router.delete('/users/:id', protectAdmin, deleteUser);
router.delete('/:id', protectAdmin, deleteUser);
router.put('/users/:id', protectAdmin, upload.single('profilePicture'), updateUser);
router.put('/:id', protectAdmin, upload.single('profilePicture'), updateUser);
router.put('/users/:id/block', protectAdmin, blockUser);
router.put('/:id/block', protectAdmin, blockUser);
router.get('/users/:id/details', protectAdmin, getUserDetails);
router.get('/:id/details', protectAdmin, getUserDetails);
router.get('/users/:id/orders', protectAdmin, getUserOrders);
router.get('/:id/orders', protectAdmin, getUserOrders);

router.put('/orders/:id/status', protectAdmin, updateOrderStatus);

// Notifications Management
router.get('/notifications', protectAdmin, getAdminNotifications);
router.post('/notifications', protectAdmin, createNotification);
router.post('/notifications/broadcast', protectAdmin, createNotification);
router.post('/notifications/send', protectAdmin, createNotification);
router.delete('/notifications/:id', protectAdmin, deleteNotification);

// Payments Management
router.get('/payments', protectAdmin, getAdminPayments);

router.put('/maintenance', protectAdmin, toggleMaintenanceMode);
router.post('/maintenance', protectAdmin, toggleMaintenanceMode); // Added POST support
router.get('/maintenance', protectAdmin, getMaintenanceMode);

router.get('/updates', protectAdmin, getAppUpdate); // Get current update
router.post('/updates', protectAdmin, publishAppUpdate); // Publish app updates
router.delete('/updates', protectAdmin, deleteAppUpdate); // Cancel current update

router.get('/app-config', protectAdmin, getAppConfig); // Get app version configs
router.put('/app-config', protectAdmin, updateAppConfig); // Update app version configs
router.delete('/app-config/:platform', protectAdmin, deleteAppConfig); // Delete app config

// Coupon Management (Direct Admin Routes)
router.get('/coupons', protectAdmin, getAdminCoupons);
router.get('/coupons/list', protectAdmin, getAdminCoupons);
router.post('/coupons/add', protectAdmin, addCoupon);
router.put('/coupons/update/:id', protectAdmin, updateCoupon);
router.put('/coupons/toggle/:id', protectAdmin, toggleCouponStatus);
router.delete('/coupons/:id', protectAdmin, deleteCoupon);

// Subscription Management (Admin)
router.get('/subscriptions', protectAdmin, getAdminSubscriptions);
router.post('/subscriptions', protectAdmin, saveAdminSubscriptionPlan);
router.put('/subscriptions', protectAdmin, saveAdminSubscriptionPlan);
router.put('/subscriptions/:id', protectAdmin, saveAdminSubscriptionPlan);
router.post('/subscriptions/:id', protectAdmin, saveAdminSubscriptionPlan);
router.delete('/subscriptions/:id', protectAdmin, (req, res) => res.json({ success: true, message: 'Plan reset' }));

// Shiprocket Management
router.post('/orders/:id/shiprocket/create', protectAdmin, pushOrderToShiprocket);
router.post('/orders/:id/shiprocket/cancel', protectAdmin, cancelOrderInShiprocket);
router.get('/orders/:id/shiprocket/track', protectAdmin, trackOrderInShiprocket);
router.post('/orders/:id/shiprocket/return', protectAdmin, createReturnInShiprocket);

// Leads Management (Admin)
router.get('/leads/export', protectAdmin, exportAdminLeads);
router.get('/leads', protectAdmin, getAdminLeads);
router.get('/leads/:id', protectAdmin, getLeadById);
router.put('/leads/:id', protectAdmin, updateAdminLead);
router.patch('/leads/:id', protectAdmin, updateAdminLead);
router.delete('/leads/:id', protectAdmin, deleteAdminLead);

// Partner Applications Management (Admin)
router.get('/partners/stats', protectAdmin, getAdminPartnerStats);
router.get('/partners/export', protectAdmin, exportAdminPartners);
router.get(['/partners', '/partners/list', '/partners/all', '/partner', '/partner-submissions'], protectAdmin, getAdminPartners);
router.get('/partners/:id', protectAdmin, getPartnerById);
router.put(['/partners/:id', '/partners/:id/status', '/partners/status/:id', '/partners/update/:id'], protectAdmin, updateAdminPartner);
router.patch(['/partners/:id', '/partners/:id/status', '/partners/status/:id', '/partners/update/:id'], protectAdmin, updateAdminPartner);
router.post(['/partners/:id', '/partners/:id/status', '/partners/status/:id', '/partners/update/:id'], protectAdmin, updateAdminPartner);
router.delete('/partners/:id', protectAdmin, deleteAdminPartner);

// Content Moderation Reports (Guideline 1.2)
router.get('/content-reports', protectAdmin, getContentReports);
router.put('/content-reports/:id', protectAdmin, updateContentReportStatus);

// Checkout Exit / Payment Cancel Feedback (Admin Analytics)
router.get('/checkout-feedback', protectAdmin, getAdminCheckoutFeedbacks);

// Buy 2 Get 1 Free Offer Hide/Unhide & Global Toggle (Admin)
router.get('/buy-2-get-1', protectAdmin, getBuy2Get1Setting);
router.put('/buy-2-get-1', protectAdmin, updateBuy2Get1Setting);
router.post('/buy-2-get-1', protectAdmin, updateBuy2Get1Setting);
router.patch('/buy-2-get-1', protectAdmin, updateBuy2Get1Setting);
router.put(['/buy-2-get-1/visibility', '/buy-2-get-1/toggle-visibility', '/buy-2-get-1/toggle'], protectAdmin, toggleBuy2Get1Visibility);
router.post(['/buy-2-get-1/visibility', '/buy-2-get-1/toggle-visibility', '/buy-2-get-1/toggle'], protectAdmin, toggleBuy2Get1Visibility);
router.patch(['/buy-2-get-1/visibility', '/buy-2-get-1/toggle-visibility', '/buy-2-get-1/toggle'], protectAdmin, toggleBuy2Get1Visibility);

// Per-Product Buy 2 Get 1 Free Toggle aliases under /api/admin/...
const adminProductBogoPaths = [
  '/toggle-bogo/:id',
  '/toggle-bogo-visibility/:id',
  '/buy-2-get-1/:id',
  '/buy-2-get-1/visibility/:id'
];
router.put(adminProductBogoPaths, protectAdmin, toggleProductBogo);
router.patch(adminProductBogoPaths, protectAdmin, toggleProductBogo);
router.post(adminProductBogoPaths, protectAdmin, toggleProductBogo);

export default router;
