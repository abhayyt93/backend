import express from 'express';
import {
  getCart,
  addToCart,
  selectBuy2Get1Offer,
  removeFromCart,
  clearCart,
} from '../controllers/cartController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.route('/')
  .get(protect, getCart);

router.route('/add')
  .post(protect, addToCart);

router.route(['/select-offer', '/buy-2-get-1'])
  .post(protect, selectBuy2Get1Offer);

router.route('/remove/:productId')
  .delete(protect, removeFromCart);

router.route('/clear')
  .delete(protect, clearCart);

export default router;
