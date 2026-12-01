import express from 'express';
import { protectStrict } from '../middleware/authMiddleware.js';
import { reportContent } from '../controllers/userController.js';

const router = express.Router();

// Guideline 1.2: Report objectionable UGC content
router.post('/report', protectStrict, reportContent);

export default router;
