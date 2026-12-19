import express from 'express';
import { 
  getSubscriptionAmount, 
  updateSubscriptionAmount,
  getAdminSubscriptions,
  saveAdminSubscriptionPlan,
  getBuy2Get1Setting,
  updateBuy2Get1Setting
} from '../controllers/settingController.js';
import { protectAdmin } from '../middleware/adminMiddleware.js';

const router = express.Router();

router.get('/subscription-amount', getSubscriptionAmount);
router.put('/subscription-amount', protectAdmin, updateSubscriptionAmount);
router.post('/subscription-amount', protectAdmin, updateSubscriptionAmount);

// Global Buy 2 Get 1 Free Setting
router.get('/buy-2-get-1', getBuy2Get1Setting);
router.put('/buy-2-get-1', protectAdmin, updateBuy2Get1Setting);
router.post('/buy-2-get-1', protectAdmin, updateBuy2Get1Setting);

// Subscriptions Aliases (Admin & Client)
router.get('/', getAdminSubscriptions);
router.get('/plans', getAdminSubscriptions);
router.get('/subscriptions', protectAdmin, getAdminSubscriptions);
router.post('/subscriptions', protectAdmin, saveAdminSubscriptionPlan);
router.put('/subscriptions', protectAdmin, saveAdminSubscriptionPlan);
router.put('/subscriptions/:id', protectAdmin, saveAdminSubscriptionPlan);
router.post('/subscriptions/:id', protectAdmin, saveAdminSubscriptionPlan);

export default router;
