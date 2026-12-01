import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import User from '../models/User.js';
import BlockedUser from '../models/BlockedUser.js';
import Report from '../models/Report.js';
import Post from '../models/Post.js';
import FriendRequest from '../models/FriendRequest.js';
import GlucoseReading from '../models/GlucoseReading.js';
import MealLog from '../models/MealLog.js';
import StepLog from '../models/StepLog.js';
import AnalysisResult from '../models/AnalysisResult.js';
import ClinicalReport from '../models/ClinicalReport.js';
import Saveaddress from '../models/Saveaddress.js';
import Cart from '../models/Cart.js';
import Order from '../models/Order.js';
import ReturnRequest from '../models/ReturnRequest.js';
import RefundRequest from '../models/RefundRequest.js';
import Notification from '../models/Notification.js';
import NotificationHistory from '../models/NotificationHistory.js';
import UserNotificationPreferences from '../models/UserNotificationPreferences.js';
import OTP from '../models/OTP.js';
import Product from '../models/Product.js';
import { sendContentReportAlertEmail } from '../config/emailService.js';

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const VALID_CONTENT_TYPES = ['post', 'comment', 'user', 'review', 'other'];

/**
 * Safely deletes a local uploaded file if its URL points to /uploads/<filename>.
 */
const deleteUploadedFileIfLocal = (fileUrl) => {
  if (!fileUrl || typeof fileUrl !== 'string') return;
  const marker = '/uploads/';
  const idx = fileUrl.indexOf(marker);
  if (idx === -1) return;

  const rawPart = fileUrl.slice(idx + marker.length).split('?')[0].split('#')[0];
  const filename = path.basename(rawPart);
  if (!filename || filename === '.' || filename === '..') return;

  const targetPath = path.join(UPLOADS_DIR, filename);
  try {
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  } catch (err) {
    console.error(`⚠️ [AccountDeletion] Failed to unlink file ${filename}:`, err.message);
  }
};

/**
 * Permanently deletes a user and cascades deletion/cleanup across all related collections and local media files.
 */
export const cascadeDeleteUserData = async (userId) => {
  const user = await User.findById(userId);
  if (!user) return null;

  // 1. Collect & delete local uploaded files (profile picture + user post media)
  deleteUploadedFileIfLocal(user.profilePicture);
  const userPosts = await Post.find({ user: user._id }).select('mediaUrls').lean();
  for (const post of userPosts) {
    if (Array.isArray(post.mediaUrls)) {
      post.mediaUrls.forEach(deleteUploadedFileIfLocal);
    }
  }

  // 2. Build OTP cleanup filter from user's identifiers
  const otpFilters = [];
  if (user.email) otpFilters.push({ email: user.email.toLowerCase() });
  if (user.phoneNumber) otpFilters.push({ phoneNumber: user.phoneNumber });

  // 3. Cascade cleanup across all user-linked collections
  await Promise.all([
    Post.deleteMany({ user: user._id }),
    Post.updateMany(
      { $or: [{ 'comments.user': user._id }, { likes: user._id }] },
      { $pull: { comments: { user: user._id }, likes: user._id } }
    ),
    User.updateMany(
      { $or: [{ friends: user._id }, { blockedUsers: user._id }] },
      { $pull: { friends: user._id, blockedUsers: user._id } }
    ),
    Product.updateMany(
      { $or: [{ notifySubscribers: user._id }, { 'reviews.user': user._id }] },
      { $pull: { notifySubscribers: user._id, reviews: { user: user._id } } }
    ),
    BlockedUser.deleteMany({ $or: [{ user_id: user._id }, { blocked_user_id: user._id }] }),
    Report.deleteMany({ $or: [{ reporter_user_id: user._id }, { reported_user_id: user._id }] }),
    FriendRequest.deleteMany({ $or: [{ sender: user._id }, { receiver: user._id }] }),
    GlucoseReading.deleteMany({ user: user._id }),
    MealLog.deleteMany({ user: user._id }),
    StepLog.deleteMany({ user: user._id }),
    AnalysisResult.deleteMany({ user: user._id }),
    ClinicalReport.deleteMany({ user: user._id }),
    Saveaddress.deleteMany({ user: user._id }),
    Cart.deleteMany({ user: user._id }),
    Order.deleteMany({ user: user._id }),
    ReturnRequest.deleteMany({ user: user._id }),
    RefundRequest.deleteMany({ user: user._id }),
    Notification.deleteMany({ user: user._id }),
    NotificationHistory.deleteMany({ user: user._id }),
    UserNotificationPreferences.deleteMany({ user: user._id }),
    otpFilters.length > 0 ? OTP.deleteMany({ $or: otpFilters }) : Promise.resolve(),
  ]);

  // 4. Delete the user account itself
  await User.deleteOne({ _id: user._id });

  return true;
};

// @desc    Record user acceptance of EULA / Terms of Use (Guideline 1.2)
// @route   POST /api/user/accept-terms
// @access  Private
export const acceptTerms = async (req, res, next) => {
  try {
    const acceptedFlag =
      req.body?.accepted_eula !== undefined
        ? Boolean(req.body.accepted_eula)
        : req.body?.accepted !== undefined
        ? Boolean(req.body.accepted)
        : true;

    if (!acceptedFlag) {
      return res.status(400).json({
        success: false,
        message: 'Terms and EULA acceptance must be true to continue.',
      });
    }

    const acceptedAt = new Date();
    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          accepted_eula: true,
          eula_accepted_at: acceptedAt,
        },
      },
      { new: true }
    ).select('_id accepted_eula eula_accepted_at');

    if (!updatedUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.status(200).json({
      success: true,
      message: 'EULA and Terms accepted successfully',
      accepted_eula: updatedUser.accepted_eula,
      eula_accepted_at: updatedUser.eula_accepted_at,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Block a user (Guideline 1.2)
// @route   POST /api/user/block
// @access  Private
export const blockUser = async (req, res, next) => {
  try {
    const body = req.body || {};
    const targetId = (
      body.blocked_user_id ||
      body.blockedUserId ||
      body.target_user_id ||
      body.targetUserId ||
      body.userId ||
      req.params.userId ||
      ''
    ).toString().trim();

    if (!targetId || !mongoose.Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid blocked_user_id is required',
      });
    }

    if (targetId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot block yourself',
      });
    }

    const targetExists = await User.exists({ _id: targetId });
    if (!targetExists) {
      return res.status(404).json({
        success: false,
        message: 'Target user not found',
      });
    }

    const reason = (body.reason || '').toString().trim();

    const blockRecord = await BlockedUser.findOneAndUpdate(
      { user_id: req.user._id, blocked_user_id: targetId },
      { $setOnInsert: { user_id: req.user._id, blocked_user_id: targetId }, $set: { reason } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    // Sync legacy User.blockedUsers & sever friend connection / pending requests
    await Promise.all([
      User.updateOne(
        { _id: req.user._id },
        { $addToSet: { blockedUsers: targetId }, $pull: { friends: targetId } }
      ),
      User.updateOne(
        { _id: targetId },
        { $pull: { friends: req.user._id } }
      ),
      FriendRequest.deleteMany({
        $or: [
          { sender: req.user._id, receiver: targetId },
          { sender: targetId, receiver: req.user._id },
        ],
      }),
    ]);

    res.status(200).json({
      success: true,
      message: 'User blocked successfully. Their content is now hidden from your feed.',
      block: blockRecord,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Unblock a user (Guideline 1.2)
// @route   POST /api/user/unblock
// @access  Private
export const unblockUser = async (req, res, next) => {
  try {
    const body = req.body || {};
    const targetId = (
      body.blocked_user_id ||
      body.blockedUserId ||
      body.target_user_id ||
      body.targetUserId ||
      body.userId ||
      req.params.userId ||
      ''
    ).toString().trim();

    if (!targetId || !mongoose.Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid blocked_user_id is required',
      });
    }

    await Promise.all([
      BlockedUser.deleteOne({ user_id: req.user._id, blocked_user_id: targetId }),
      User.updateOne({ _id: req.user._id }, { $pull: { blockedUsers: targetId } }),
    ]);

    res.status(200).json({
      success: true,
      message: 'User unblocked successfully',
      blocked_user_id: targetId,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get blocked users list for requesting user (Guideline 1.2)
// @route   GET /api/user/blocked-list
// @access  Private
export const getBlockedUsersList = async (req, res, next) => {
  try {
    // Reconcile any legacy blockedUsers entries into BlockedUser collection
    const currentUser = await User.findById(req.user._id).select('blockedUsers').lean();
    const legacyIds = Array.isArray(currentUser?.blockedUsers) ? currentUser.blockedUsers : [];

    if (legacyIds.length > 0) {
      await Promise.all(
        legacyIds.map((blockedId) =>
          BlockedUser.updateOne(
            { user_id: req.user._id, blocked_user_id: blockedId },
            { $setOnInsert: { user_id: req.user._id, blocked_user_id: blockedId } },
            { upsert: true }
          )
        )
      );
    }

    const blocks = await BlockedUser.find({ user_id: req.user._id })
      .populate('blocked_user_id', 'name profilePicture')
      .sort({ created_at: -1 })
      .lean();

    const blockedUsers = blocks
      .filter((b) => b.blocked_user_id)
      .map((b) => ({
        id: b._id,
        user_id: b.user_id,
        blocked_user_id: b.blocked_user_id._id,
        name: b.blocked_user_id.name || '',
        profilePicture: b.blocked_user_id.profilePicture || '',
        reason: b.reason || '',
        created_at: b.created_at,
      }));

    res.status(200).json({
      success: true,
      count: blockedUsers.length,
      blockedUsers,
      data: blockedUsers,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Report objectionable content or user (Guideline 1.2)
// @route   POST /api/content/report
// @access  Private
export const reportContent = async (req, res, next) => {
  try {
    const body = req.body || {};
    const contentId = (
      body.content_id ||
      body.contentId ||
      body.postId ||
      body.commentId ||
      body.targetId ||
      ''
    ).toString().trim();

    const rawType = (body.content_type || body.contentType || 'post').toString().trim().toLowerCase();
    const contentType = VALID_CONTENT_TYPES.includes(rawType) ? rawType : null;
    const reason = (body.reason || body.reportReason || body.message || '').toString().trim();
    const details = (body.details || body.description || '').toString().trim();

    if (!contentId) {
      return res.status(400).json({ success: false, message: 'content_id is required' });
    }
    if (!contentType) {
      return res.status(400).json({
        success: false,
        message: `Invalid content_type. Allowed values: ${VALID_CONTENT_TYPES.join(', ')}`,
      });
    }
    if (!reason) {
      return res.status(400).json({ success: false, message: 'reason is required' });
    }

    // Resolve reported_user_id if provided or infer from target content
    let reportedUserId = (body.reported_user_id || body.reportedUserId || '').toString().trim() || null;
    if (reportedUserId && !mongoose.Types.ObjectId.isValid(reportedUserId)) {
      reportedUserId = null;
    }

    if (!reportedUserId && mongoose.Types.ObjectId.isValid(contentId)) {
      if (contentType === 'post') {
        const postDoc = await Post.findById(contentId).select('user').lean();
        if (postDoc?.user) reportedUserId = postDoc.user.toString();
      } else if (contentType === 'comment') {
        const postWithComment = await Post.findOne(
          { 'comments._id': contentId },
          { 'comments.$': 1 }
        ).lean();
        const commentUser = postWithComment?.comments?.[0]?.user;
        if (commentUser) reportedUserId = commentUser.toString();
      } else if (contentType === 'user') {
        reportedUserId = contentId;
      }
    }

    const report = await Report.findOneAndUpdate(
      {
        reporter_user_id: req.user._id,
        content_id: contentId,
        content_type: contentType,
      },
      {
        $set: {
          reported_user_id: reportedUserId || null,
          reason,
          details,
          status: 'pending',
        },
        $setOnInsert: {
          reporter_user_id: req.user._id,
          content_id: contentId,
          content_type: contentType,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    const reportedUserDoc = reportedUserId
      ? await User.findById(reportedUserId).select('name').lean()
      : null;

    // Trigger non-blocking admin email notification for 24-hour SLA review
    void sendContentReportAlertEmail({
      report,
      reporter: req.user,
      reportedUser: reportedUserDoc,
    });

    res.status(201).json({
      success: true,
      message: 'Content reported successfully. It has been hidden from your feed and queued for moderation review within 24 hours.',
      report,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Permanently delete user account & all personal data (Guideline 5.1.1)
// @route   DELETE /api/user/account | POST /api/user/delete-account
// @access  Private (Strict JWT)
export const deleteAccount = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const deleted = await cascadeDeleteUserData(userId);

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'User account not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Your account and all associated personal data have been permanently deleted.',
    });
  } catch (error) {
    next(error);
  }
};
