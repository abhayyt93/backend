import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import connectDB from './config/db.js';
import authRoutes from './routes/authRoutes.js';
import addressRoutes from './routes/addressRoutes.js';
import { errorHandler } from './middleware/errorMiddleware.js';
import notificationRoutes from './routes/notificationRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import { maintenanceMiddleware } from './middleware/maintenanceMiddleware.js';
import { upload, uploadAny } from './middleware/uploadMiddleware.js';

import productRoutes from './routes/productRoutes.js';
import { getAllReviews } from './controllers/productController.js';
import wishlistRoutes from './routes/wishlistRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import couponRoutes from './routes/couponRoutes.js';
import returnRoutes from './routes/returnRoutes.js';
import refundRoutes from './routes/refundRoutes.js';
import shiprocketRoutes from './routes/shiprocketRoutes.js';
import glucoRoutes from './routes/glucoRoutes.js';
import emergencyRoutes from './routes/emergencyRoutes.js';
import postRoutes from './routes/postRoutes.js';
import cartRoutes from './routes/cartRoutes.js';
import checkoutFeedbackRoutes from './routes/checkoutFeedbackRoutes.js';
import scanRoutes from './routes/scanRoutes.js';
import subscriptionRoutes from './routes/subscriptionRoutes.js';
import webhooksRoutes from './routes/webhooksRoutes.js';
import metaRoutes from './routes/metaRoutes.js';
import settingRoutes from './routes/settingRoutes.js';
import {
  getBuy2Get1Setting,
  updateBuy2Get1Setting,
  toggleBuy2Get1Visibility
} from './controllers/settingController.js';
import { toggleProductBogo } from './controllers/productController.js';
import {
  adminLogin,
  adminSignup,
  adminSignupVerify,
  forgotPassword,
  verifyOTP,
  resetPassword,
  getDashboardData
} from './controllers/adminController.js';
import { protectAdmin } from './middleware/adminMiddleware.js';
import stepRoutes from './routes/stepRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import blogRoutes from './routes/blogRoutes.js';
import leadRoutes from './routes/leadRoutes.js';
import partnerRoutes from './routes/partnerRoutes.js';
import notificationPreferencesRoutes from './routes/notificationPreferences.js';
import notificationAnalysisRoutes from './routes/notificationAnalysis.js';
import notificationHistoryRoutes from './routes/notificationHistory.js';
import userRoutes from './routes/userRoutes.js';
import contentRoutes from './routes/contentRoutes.js';
import commentRoutes from './routes/commentRoutes.js';
import { initNotificationScheduler } from './services/notificationScheduler.js';
import './config/firebase.js';

// Load env variables
dotenv.config();

// Connect to Database
await connectDB();

// Initialize Midnight Step Reset Scheduler (checks IST midnight every 30s)
import { initMidnightResetScheduler } from './controllers/stepController.js';
initMidnightResetScheduler();

// Initialize Smart Health Notification Scheduler (Cron Jobs)
initNotificationScheduler();

const app = express();
app.set('trust proxy', true);

// Middlewares
const allowedOrigins = process.env.ALLOWED_ORIGINS 
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
  : null;

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser clients (Flutter app, mobile apps, curl, server-to-server)
    if (!origin) return callback(null, true);
    // If no specific ALLOWED_ORIGINS set or contains wildcard '*', allow all
    if (!allowedOrigins || allowedOrigins.length === 0 || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true
}));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: false }));

// Maintenance Middleware (Intercepts user requests)
app.use(maintenanceMiddleware);

// Make uploads folder static so images can be accessed
import path from 'path';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/address', addressRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/notification', notificationRoutes); // Alias
app.use('/api/admin/notifications', notificationRoutes); // Admin alias

// Notification Preferences (User + Admin Base URL aliases)
app.use('/api/notification-preferences', notificationPreferencesRoutes);
app.use('/api/notifications/preferences', notificationPreferencesRoutes);
app.use('/api/admin/notification-preferences', notificationPreferencesRoutes); // Admin alias
app.use('/api/admin/notifications/preferences', notificationPreferencesRoutes);
app.use('/admin/notification-preferences', notificationPreferencesRoutes);
app.use('/api/api/admin/notification-preferences', notificationPreferencesRoutes);

// Notification Analysis (User + Admin Base URL aliases)
app.use('/api/notification-analysis', notificationAnalysisRoutes);
app.use('/api/notifications/analysis', notificationAnalysisRoutes);
app.use('/api/admin/notification-analysis', notificationAnalysisRoutes); // Admin alias
app.use('/api/admin/notifications/analysis', notificationAnalysisRoutes);
app.use('/admin/notification-analysis', notificationAnalysisRoutes);
app.use('/api/api/admin/notification-analysis', notificationAnalysisRoutes);

// Notification History (User + Admin Base URL aliases)
app.use('/api/notification-history', notificationHistoryRoutes);
app.use('/api/notifications/history', notificationHistoryRoutes);
app.use('/api/admin/notification-history', notificationHistoryRoutes); // Admin alias
app.use('/api/admin/notifications/history', notificationHistoryRoutes);
app.use('/admin/notification-history', notificationHistoryRoutes);
app.use('/api/api/admin/notification-history', notificationHistoryRoutes);

app.use('/api/payment', paymentRoutes);
app.use('/api/order', orderRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);
app.use('/admin', adminRoutes);
app.use('/api/api/admin', adminRoutes);

// Direct Admin Auth & Dashboard aliases (for Admin App calling /api/login, /api/dashboard, etc.)
app.post('/api/login', adminLogin);
app.post('/api/signup', adminSignup);
app.post('/api/signup-verify', adminSignupVerify);
app.post('/api/forgot-password', forgotPassword);
app.post('/api/verify-otp', verifyOTP);
app.post('/api/reset-password', resetPassword);
app.get('/api/dashboard', protectAdmin, getDashboardData);
app.use('/api/users', adminRoutes); // Admin User Management aliases
app.use('/users', adminRoutes);
app.use('/api/admin/users', adminRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/products', productRoutes);
app.get('/api/reviews', getAllReviews);
app.use('/api/admin/products', productRoutes); // Alias for Admin Panel Base URL compatibility
app.use('/products', productRoutes);           // Handles admin frontend missing /api
app.use('/admin/products', productRoutes);     // Handles admin frontend /admin/products
app.use('/api/api/products', productRoutes);   // Handles admin frontend double /api/api
app.use('/api/api/admin/products', productRoutes);
app.use('/api/wishlist', wishlistRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/admin/categories', categoryRoutes); // Alias for Admin compatibility
app.use('/api/coupons', couponRoutes);
app.use('/api/admin/coupons', couponRoutes); // Alias for Admin compatibility
app.use('/api/return', returnRoutes);
app.use('/api/refund', refundRoutes);
app.use('/api/shiprocket', shiprocketRoutes);
app.use('/api/gluco', glucoRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/checkout-feedback', checkoutFeedbackRoutes);
app.use('/api/order/exit-feedback', checkoutFeedbackRoutes);
app.use('/api/scans', scanRoutes);
app.use('/api/scan', scanRoutes);
app.use('/api/vitals', scanRoutes);
app.use('/api/vital', scanRoutes);
app.use('/api/biomarkers', scanRoutes);
app.use('/scans', scanRoutes);
app.use('/scan', scanRoutes);
app.use('/vitals', scanRoutes);
app.use('/vital', scanRoutes);
app.use('/api/api/scans', scanRoutes);
app.use('/api/api/vitals', scanRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/webhooks', webhooksRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/admin/settings', settingRoutes); // Alias for Admin compatibility

// Direct Buy 2 Get 1 Free aliases (/api/buy-2-get-1, /buy-2-get-1, etc.)
const bogoDirectBases = [
  '/api/buy-2-get-1',
  '/buy-2-get-1',
  '/api/api/buy-2-get-1',
  '/api/api/admin/buy-2-get-1'
];
for (const base of bogoDirectBases) {
  app.get(base, getBuy2Get1Setting);
  app.put(base, protectAdmin, updateBuy2Get1Setting);
  app.post(base, protectAdmin, updateBuy2Get1Setting);
  app.patch(base, protectAdmin, updateBuy2Get1Setting);
  app.put([`${base}/visibility`, `${base}/toggle-visibility`, `${base}/toggle`], protectAdmin, toggleBuy2Get1Visibility);
  app.post([`${base}/visibility`, `${base}/toggle-visibility`, `${base}/toggle`], protectAdmin, toggleBuy2Get1Visibility);
  app.patch([`${base}/visibility`, `${base}/toggle-visibility`, `${base}/toggle`], protectAdmin, toggleBuy2Get1Visibility);
  app.put([`${base}/:id`, `${base}/visibility/:id`], protectAdmin, toggleProductBogo);
  app.post([`${base}/:id`, `${base}/visibility/:id`], protectAdmin, toggleProductBogo);
  app.patch([`${base}/:id`, `${base}/visibility/:id`], protectAdmin, toggleProductBogo);
}
app.use('/api/admin/subscriptions', settingRoutes); // Admin alias for subscriptions
app.use('/admin/subscriptions', settingRoutes);
app.use('/api/subscriptions', settingRoutes);
app.use('/subscriptions', settingRoutes);
app.use('/api/steps', stepRoutes);
app.use('/api/footsteps', stepRoutes);
app.use('/api/water', stepRoutes);
app.use('/api/api/steps', stepRoutes); // Handles frontend double /api/api
app.use('/api/api/footsteps', stepRoutes);
app.use('/api/api/water', stepRoutes);
app.use('/steps', stepRoutes);         // Handles frontend missing /api
app.use('/footsteps', stepRoutes);
app.use('/water', stepRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/report', reportRoutes);
app.use('/reports', reportRoutes);
app.use('/report', reportRoutes);
app.use('/api/api/reports', reportRoutes);
app.use('/api/blogs', blogRoutes);

// Leads Management (User Capture & Admin Endpoints)
app.use('/api/leads', leadRoutes);
app.use('/api/lead', leadRoutes);
app.use('/api/admin/leads', leadRoutes);
app.use('/admin/leads', leadRoutes);
app.use('/api/api/admin/leads', leadRoutes);

// Partner Form / Inquiries Management (Public Submit & Admin Endpoints)
app.use('/api/partners', partnerRoutes);
app.use('/api/partner', partnerRoutes);
app.use('/partners', partnerRoutes);
app.use('/partner', partnerRoutes);
app.use('/api/partner-submissions', partnerRoutes);
app.use('/partner-submissions', partnerRoutes);
app.use('/api/admin/partners', partnerRoutes);
app.use('/api/admin/partner', partnerRoutes);
app.use('/api/admin/partner-submissions', partnerRoutes);
app.use('/admin/partners', partnerRoutes);
app.use('/admin/partner', partnerRoutes);
app.use('/admin/partner-submissions', partnerRoutes);
app.use('/api/api/partners', partnerRoutes);
app.use('/api/api/admin/partners', partnerRoutes);

// Generic upload endpoint in case frontend hits /api/upload directly (supports single and multiple images)
app.post('/api/upload', uploadAny, (req, res) => {
  const files = req.files && req.files.length > 0 ? req.files : (req.file ? [req.file] : []);
  if (files.length === 0) {
    return res.status(400).send({ message: 'No image uploaded' });
  }
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const imageUrls = files.map(file => `${baseUrl}/uploads/${file.filename}`);
  const imageUrl = imageUrls[0];
  res.json({ 
    success: true,
    message: `${imageUrls.length} image(s) uploaded successfully`,
    imageUrl,
    images: imageUrls,
    imageUrls
  });
});

app.post(['/api/admin/upload-image', '/api/admin/upload-images'], uploadAny, (req, res) => {
  const files = req.files && req.files.length > 0 ? req.files : (req.file ? [req.file] : []);
  if (files.length === 0) {
    return res.status(400).send({ message: 'No image uploaded' });
  }
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const imageUrls = files.map(file => `${baseUrl}/uploads/${file.filename}`);
  const imageUrl = imageUrls[0];
  res.json({ 
    success: true,
    message: `${imageUrls.length} image(s) uploaded successfully`,
    imageUrl,
    images: imageUrls,
    imageUrls
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'Kosmico Auth API is running' });
});

// 404 JSON fallback middleware for undefined routes (prevents Flutter HTML FormatException)
app.use((req, res, next) => {
  console.warn(`⚠️ [404] ${req.method} ${req.originalUrl}`);
  res.status(404).json({
    success: false,
    message: `Cannot ${req.method} ${req.originalUrl} - Endpoint not found`,
    error: 'Not Found'
  });
});

// Error middleware
app.use(errorHandler);

// Port configuration
const PORT = process.env.PORT || 5000;

import { Server } from 'socket.io';

const server = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

// Initialize Socket.io
const io = new Server(server, {
  cors: {
    origin: "*", // Allow all origins for the frontend
    methods: ["GET", "POST"]
  }
});

io.on('connection', (socket) => {
  console.log(`🔌 User connected via Socket.io: ${socket.id}`);

  socket.on('disconnect', () => {
    console.log(`🔌 User disconnected: ${socket.id}`);
  });
});

// Make io available inside routes
app.set('io', io);

// Handle port already in use error gracefully
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Port ${PORT} is already in use!`);
    console.error(`💡 Fix: Run this command first → npx kill-port ${PORT}`);
    console.error(`   Then run: npm run dev`);
    process.exit(1);
  }
  throw err;
});
