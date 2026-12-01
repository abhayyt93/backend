import express from 'express';
import {
  createPost,
  getFeed,
  getUserPosts,
  getPostById,
  updatePost,
  deletePost,
  toggleLike,
  getComments,
  addComment,
  addFriend,
  sendFriendRequest,
  acceptFriendRequest,
  rejectFriendRequest,
  getPendingRequests
} from '../controllers/postController.js';
import { protect } from '../middleware/authMiddleware.js';

import { upload } from '../middleware/uploadMiddleware.js';

const router = express.Router();

// Routes
router.post('/', protect, upload.any(), createPost);
router.get('/', protect, getFeed);
router.get('/feed', protect, getFeed);
router.get('/user/:userId', protect, getUserPosts);
// Friend Request System (New)
router.get('/friend-requests', protect, getPendingRequests);
router.get('/friend-requests/pending', protect, getPendingRequests);
router.get('/friend-request/pending', protect, getPendingRequests);
router.post('/friend-request/send/:userId', protect, sendFriendRequest);
router.post('/friend-request/accept/:requestId', protect, acceptFriendRequest);
router.post('/friend-request/reject/:requestId', protect, rejectFriendRequest);

// Post by ID routes
router.get('/:id', protect, getPostById);
router.put('/:id', protect, upload.any(), updatePost);
router.delete('/:id', protect, deletePost);

// Interactions
router.post('/:id/like', protect, toggleLike);
router.get('/:id/comments', protect, getComments);
router.post('/:id/comments', protect, addComment);

// Legacy Testing route to add friends directly (Fallback for old app versions)
router.post('/friend/:id', protect, addFriend);

export default router;
