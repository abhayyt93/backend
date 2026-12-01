import express from 'express';
import { protectStrict } from '../middleware/authMiddleware.js';
import {
  acceptTerms,
  blockUser,
  unblockUser,
  getBlockedUsersList,
  deleteAccount,
} from '../controllers/userController.js';

const router = express.Router();

// Guideline 1.2: EULA / Terms acceptance & user blocking
router.post('/accept-terms', protectStrict, acceptTerms);
router.post('/block', protectStrict, blockUser);
router.post('/unblock', protectStrict, unblockUser);
router.get('/blocked-list', protectStrict, getBlockedUsersList);

// Guideline 5.1.1: Self-service account & data deletion
router.delete('/account', protectStrict, deleteAccount);
router.post('/delete-account', protectStrict, deleteAccount);

export default router;
