import express from 'express';
import multer from 'multer';
import {
  createPartnerInquiry,
  getAdminPartners,
  getAdminPartnerStats,
  exportAdminPartners,
  getPartnerById,
  updateAdminPartner,
  deleteAdminPartner
} from '../controllers/partnerController.js';
import { protectAdmin } from '../middleware/adminMiddleware.js';
import { partnerRateLimiter } from '../middleware/leadRateLimiter.js';

const router = express.Router();
const formParser = multer();

// Allow JSON, urlencoded, or FormData (multipart/form-data) submissions
const parseOptionalMultipart = (req, res, next) => {
  if (req.is('multipart/form-data')) {
    return formParser.none()(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message || 'Invalid form data'
        });
      }
      next();
    });
  }
  return next();
};

// ----------------------------------------------------
// Public Endpoints
// ----------------------------------------------------
router.post(
  ['/', '/submit', '/apply', '/create', '/register', '/inquiry'],
  partnerRateLimiter,
  parseOptionalMultipart,
  createPartnerInquiry
);

// ----------------------------------------------------
// Admin Protected Endpoints
// ----------------------------------------------------
router.get('/stats', protectAdmin, getAdminPartnerStats);
router.get('/export', protectAdmin, exportAdminPartners);
router.get(['/', '/list', '/all'], protectAdmin, getAdminPartners);
router.get('/:id', protectAdmin, getPartnerById);
router.put(['/:id', '/:id/status', '/status/:id', '/update/:id'], protectAdmin, updateAdminPartner);
router.patch(['/:id', '/:id/status', '/status/:id', '/update/:id'], protectAdmin, updateAdminPartner);
router.post(['/:id', '/:id/status', '/status/:id', '/update/:id'], protectAdmin, updateAdminPartner);
router.delete('/:id', protectAdmin, deleteAdminPartner);

export default router;
