import express from 'express';
import { protect } from '../middleware/authMiddleware.js';
import { getComments } from '../controllers/postController.js';

const router = express.Router();

// Filtered comment retrieval endpoint (excludes blocked users and reported content_ids)
router.get('/', protect, getComments);
router.get('/:postId', protect, getComments);

export default router;
