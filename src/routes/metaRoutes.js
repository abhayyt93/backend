import express from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { trackMetaEvent } from '../controllers/metaController.js';

const router = express.Router();

/**
 * Attach req.user if a valid Bearer token is present, without blocking anonymous visitors.
 */
const optionalAuth = async (req, _res, next) => {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^bearer\s+/i, '').trim();
      if (token && process.env.JWT_SECRET) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?.id) {
          req.user = await User.findById(decoded.id).select('-password');
        }
      }
    }
  } catch {
    // Ignore invalid/expired tokens for anonymous storefront tracking
  }
  next();
};

router.post('/events', optionalAuth, trackMetaEvent);

export default router;
