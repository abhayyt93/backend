import express from 'express';
import {
  getCheckoutExitReasons,
  submitCheckoutFeedback,
  getAdminCheckoutFeedbacks,
} from '../controllers/checkoutFeedbackController.js';
import { protectAdmin } from '../middleware/adminMiddleware.js';

const router = express.Router();

router.get('/reasons', getCheckoutExitReasons);
router.post('/', submitCheckoutFeedback);
router.get('/admin', protectAdmin, getAdminCheckoutFeedbacks);

export default router;
