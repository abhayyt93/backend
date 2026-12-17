import express from 'express';
import multer from 'multer';
import path from 'path';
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

// Optional multipart/form-data parser so frontend forms using FormData (with or without files) work seamlessly
const partnerStorage = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, 'uploads/');
  },
  filename(req, file, cb) {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `partner-${uniqueSuffix}${path.extname(file.originalname)}`);
  }
});

const partnerUpload = multer({
  storage: partnerStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const allowed = /jpeg|jpg|png|webp|gif|pdf|doc|docx/;
    const extOk = allowed.test(path.extname(file.originalname).toLowerCase());
    if (extOk) {
      return cb(null, true);
    }
    cb(new Error('Unsupported file format. Allowed: jpg, png, webp, pdf, doc, docx'));
  }
});

const parseOptionalMultipart = (req, res, next) => {
  if (req.is('multipart/form-data')) {
    return partnerUpload.any()(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          success: false,
          message: err.message || 'Error uploading attachment'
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
// POST /api/partners (and common aliases: /submit, /apply, /create, /register, /inquiry)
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
router.put('/:id', protectAdmin, updateAdminPartner);
router.patch('/:id', protectAdmin, updateAdminPartner);
router.delete('/:id', protectAdmin, deleteAdminPartner);

export default router;
