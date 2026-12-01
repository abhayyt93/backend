import mongoose from 'mongoose';
import Post from '../models/Post.js';
import User from '../models/User.js';
import FriendRequest from '../models/FriendRequest.js';
import BlockedUser from '../models/BlockedUser.js';
import Report from '../models/Report.js';

/**
 * Fetches all moderation exclusions for a requesting user:
 * - Blocked user IDs (merged from BlockedUser collection and legacy User.blockedUsers)
 * - Specific post & comment content_ids reported by this user
 */
const getModerationFiltersForUser = async (userId) => {
  const [currentUser, blockRecords, reportRecords] = await Promise.all([
    User.findById(userId).select('friends blockedUsers').lean(),
    BlockedUser.find({ user_id: userId }).select('blocked_user_id').lean(),
    Report.find({ reporter_user_id: userId }).select('content_id content_type').lean(),
  ]);

  const blockedIdSet = new Set();
  for (const id of currentUser?.blockedUsers || []) {
    if (id) blockedIdSet.add(id.toString());
  }
  for (const b of blockRecords || []) {
    if (b.blocked_user_id) blockedIdSet.add(b.blocked_user_id.toString());
  }

  const blockedObjectIds = Array.from(blockedIdSet)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const reportedPostIdSet = new Set();
  const reportedCommentIdSet = new Set();

  for (const r of reportRecords || []) {
    const cid = (r.content_id || '').toString();
    if (!cid) continue;
    if (r.content_type === 'comment') {
      reportedCommentIdSet.add(cid);
    } else if (r.content_type === 'post') {
      reportedPostIdSet.add(cid);
    } else if (r.content_type === 'user' && mongoose.Types.ObjectId.isValid(cid)) {
      blockedIdSet.add(cid);
      blockedObjectIds.push(new mongoose.Types.ObjectId(cid));
    } else {
      reportedPostIdSet.add(cid);
      reportedCommentIdSet.add(cid);
    }
  }

  const reportedPostObjectIds = Array.from(reportedPostIdSet)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  return {
    currentUser,
    friendIds: currentUser?.friends || [],
    blockedIdSet,
    blockedObjectIds,
    reportedPostIdSet,
    reportedPostObjectIds,
    reportedCommentIdSet,
  };
};

/**
 * Strips comments authored by blocked users or matching reported comment IDs,
 * and normalizes legacy response aliases on a post document.
 */
const formatPostWithModeration = (postDoc, blockedIdSet, reportedCommentIdSet) => {
  const post = typeof postDoc.toJSON === 'function' ? postDoc.toJSON() : { ...postDoc };
  if (Array.isArray(post.comments)) {
    post.comments = post.comments.filter((c) => {
      const commentId = c?._id ? c._id.toString() : '';
      const authorId = c?.user?._id ? c.user._id.toString() : c?.user ? c.user.toString() : '';
      if (commentId && reportedCommentIdSet.has(commentId)) return false;
      if (authorId && blockedIdSet.has(authorId)) return false;
      return true;
    });
  }
  post.imageUrl = post.mediaUrls && post.mediaUrls.length > 0 ? post.mediaUrls[0] : null;
  post.text = post.content;
  return post;
};

// @desc    Create a new post
// @route   POST /api/posts
// @access  Private
export const createPost = async (req, res) => {
  try {
    const { content, text, caption, mediaUrls, imageUrl, images, privacyLevel, tags, location } = req.body;

    let finalMediaUrls = [];
    if (mediaUrls) finalMediaUrls = Array.isArray(mediaUrls) ? mediaUrls : [mediaUrls];
    
    if (finalMediaUrls.length === 0) {
      if (imageUrl) finalMediaUrls = [imageUrl];
      else if (images) finalMediaUrls = Array.isArray(images) ? images : [images];
    }

    // Process files if uploaded via multipart/form-data
    if (req.files && req.files.length > 0) {
      const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
      req.files.forEach(file => {
        finalMediaUrls.push(`${baseUrl}/uploads/${file.filename}`);
      });
    }

    const newPost = new Post({
      user: req.user._id,
      content: content || text || caption || '',
      mediaUrls: finalMediaUrls,
      privacyLevel: privacyLevel || 'public',
      tags: tags || [],
      location
    });

    const savedPost = await newPost.save();
    
    // Add aliases for the frontend
    const postResponse = savedPost.toJSON();
    postResponse.imageUrl = postResponse.mediaUrls.length > 0 ? postResponse.mediaUrls[0] : null;
    postResponse.text = postResponse.content;

    res.status(201).json(postResponse);
  } catch (error) {
    res.status(500).json({ message: 'Error creating post', error: error.message });
  }
};

// @desc    Get Feed (Public + Friends + Own Posts) with Blocked & Reported filtering
// @route   GET /api/posts/feed | GET /api/posts
// @access  Private
export const getFeed = async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const skip = (page - 1) * limit;

    const {
      friendIds,
      blockedIdSet,
      blockedObjectIds,
      reportedPostObjectIds,
      reportedCommentIdSet,
    } = await getModerationFiltersForUser(req.user._id);

    const visibleFriends = friendIds.filter((fid) => fid && !blockedIdSet.has(fid.toString()));

    const queryConditions = [
      { visibility: 'published' },
      {
        $or: [
          { privacyLevel: 'public' },
          { user: req.user._id },
          { privacyLevel: 'friends', user: { $in: visibleFriends } },
        ],
      },
    ];

    if (blockedObjectIds.length > 0) {
      queryConditions.push({ user: { $nin: blockedObjectIds } });
    }
    if (reportedPostObjectIds.length > 0) {
      queryConditions.push({ _id: { $nin: reportedPostObjectIds } });
    }

    const query = { $and: queryConditions };

    const [posts, total] = await Promise.all([
      Post.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('user', 'name profilePicture'),
      Post.countDocuments(query),
    ]);

    const formattedPosts = posts.map((p) =>
      formatPostWithModeration(p, blockedIdSet, reportedCommentIdSet)
    );

    res.json({
      posts: formattedPosts,
      page,
      pages: Math.ceil(total / limit),
      total,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching feed', error: error.message });
  }
};

// @desc    Get all posts by a specific user (respecting blocks & reports)
// @route   GET /api/posts/user/:userId
// @access  Private
export const getUserPosts = async (req, res) => {
  try {
    const { userId } = req.params;
    const {
      friendIds,
      blockedIdSet,
      reportedPostObjectIds,
      reportedCommentIdSet,
    } = await getModerationFiltersForUser(req.user._id);

    if (blockedIdSet.has(userId.toString())) {
      return res.json([]);
    }

    const isSelf = userId === req.user._id.toString();
    const isFriend = friendIds.some((id) => id.toString() === userId.toString());

    const orConditions = [{ privacyLevel: 'public' }];
    if (isSelf) {
      orConditions.push({ privacyLevel: 'private' }, { privacyLevel: 'friends' });
    } else if (isFriend) {
      orConditions.push({ privacyLevel: 'friends' });
    }

    const query = {
      user: userId,
      visibility: 'published',
      $or: orConditions,
      ...(reportedPostObjectIds.length > 0 ? { _id: { $nin: reportedPostObjectIds } } : {}),
    };

    const posts = await Post.find(query)
      .sort({ createdAt: -1 })
      .populate('user', 'name profilePicture');

    const formattedPosts = posts.map((p) =>
      formatPostWithModeration(p, blockedIdSet, reportedCommentIdSet)
    );

    res.json(formattedPosts);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching user posts', error: error.message });
  }
};

// @desc    Get post by ID (respecting blocks & reports)
// @route   GET /api/posts/:id
// @access  Private
export const getPostById = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id).populate('user', 'name profilePicture');

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const {
      friendIds,
      blockedIdSet,
      reportedPostIdSet,
      reportedCommentIdSet,
    } = await getModerationFiltersForUser(req.user._id);

    const postAuthorId = post.user?._id ? post.user._id.toString() : post.user?.toString();
    if (
      (postAuthorId && blockedIdSet.has(postAuthorId)) ||
      reportedPostIdSet.has(post._id.toString())
    ) {
      return res.status(404).json({ message: 'Post not found' });
    }

    // Access check
    const isSelf = postAuthorId === req.user._id.toString();
    const isFriend = friendIds.some((id) => id.toString() === postAuthorId);

    if (post.privacyLevel === 'private' && !isSelf) {
      return res.status(403).json({ message: 'Not authorized to view this post' });
    }
    if (post.privacyLevel === 'friends' && !isSelf && !isFriend) {
      return res.status(403).json({ message: 'Not authorized to view this post' });
    }

    res.json(formatPostWithModeration(post, blockedIdSet, reportedCommentIdSet));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching post', error: error.message });
  }
};

// @desc    Update a post
// @route   PUT /api/posts/:id
// @access  Private
export const updatePost = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    if (post.user.toString() !== req.user._id.toString()) {
      return res.status(401).json({ message: 'User not authorized to update this post' });
    }

    const { content, text, caption, mediaUrls, imageUrl, images, privacyLevel, tags, location, visibility } = req.body;

    const finalContent = content || text || caption;
    if (finalContent) post.content = finalContent;

    let finalMediaUrls = mediaUrls;
    if (!finalMediaUrls) {
      if (imageUrl) finalMediaUrls = [imageUrl];
      else if (images) finalMediaUrls = Array.isArray(images) ? images : [images];
    }

    // Process files if uploaded via multipart/form-data
    if (req.files && req.files.length > 0) {
      finalMediaUrls = finalMediaUrls || [];
      const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
      req.files.forEach(file => {
        finalMediaUrls.push(`${baseUrl}/uploads/${file.filename}`);
      });
    }

    if (finalMediaUrls) post.mediaUrls = finalMediaUrls;
    if (privacyLevel) post.privacyLevel = privacyLevel;
    if (tags) post.tags = tags;
    if (location) post.location = location;
    if (visibility) post.visibility = visibility;
    
    post.isEdited = true;

    const updatedPost = await post.save();

    // Add aliases for the frontend
    const postResponse = updatedPost.toJSON();
    postResponse.imageUrl = postResponse.mediaUrls.length > 0 ? postResponse.mediaUrls[0] : null;
    postResponse.text = postResponse.content;

    res.json(postResponse);
  } catch (error) {
    res.status(500).json({ message: 'Error updating post', error: error.message });
  }
};

// @desc    Delete a post
// @route   DELETE /api/posts/:id
// @access  Private
export const deletePost = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    if (post.user.toString() !== req.user._id.toString()) {
      return res.status(401).json({ message: 'User not authorized to delete this post' });
    }

    await post.deleteOne();
    res.json({ message: 'Post removed' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting post', error: error.message });
  }
};

// @desc    Like or Unlike a post
// @route   POST /api/posts/:id/like
// @access  Private
export const toggleLike = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    // Check if user already liked the post
    const isLiked = post.likes.includes(req.user._id);

    if (isLiked) {
      // Unlike
      post.likes = post.likes.filter(userId => userId.toString() !== req.user._id.toString());
    } else {
      // Like
      post.likes.push(req.user._id);
    }

    await post.save();
    res.json({ likes: post.likes, likesCount: post.likes.length });
  } catch (error) {
    res.status(500).json({ message: 'Error toggling like', error: error.message });
  }
};

// @desc    Get comments for a post or across visible posts (excluding blocked users & reported comments)
// @route   GET /api/posts/:id/comments | GET /api/comments
// @access  Private
export const getComments = async (req, res) => {
  try {
    const postId = req.params.id || req.params.postId || req.query.postId || req.query.post_id;
    const {
      friendIds,
      blockedIdSet,
      blockedObjectIds,
      reportedPostIdSet,
      reportedPostObjectIds,
      reportedCommentIdSet,
    } = await getModerationFiltersForUser(req.user._id);

    if (postId) {
      if (!mongoose.Types.ObjectId.isValid(postId)) {
        return res.status(400).json({ message: 'Invalid post ID' });
      }

      const post = await Post.findById(postId).populate('comments.user', 'name profilePicture');
      if (!post) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const postAuthorId = post.user?.toString();
      if ((postAuthorId && blockedIdSet.has(postAuthorId)) || reportedPostIdSet.has(post._id.toString())) {
        return res.status(404).json({ message: 'Post not found' });
      }

      const isSelf = postAuthorId === req.user._id.toString();
      const isFriend = friendIds.some((id) => id.toString() === postAuthorId);
      if (post.privacyLevel === 'private' && !isSelf) {
        return res.status(403).json({ message: 'Not authorized to view comments for this post' });
      }
      if (post.privacyLevel === 'friends' && !isSelf && !isFriend) {
        return res.status(403).json({ message: 'Not authorized to view comments for this post' });
      }

      const formatted = formatPostWithModeration(post, blockedIdSet, reportedCommentIdSet);
      return res.json({
        success: true,
        comments: formatted.comments || [],
        total: (formatted.comments || []).length,
      });
    }

    // If called without postId (GET /api/comments), return filtered comments across visible posts
    const visibleFriends = friendIds.filter((fid) => fid && !blockedIdSet.has(fid.toString()));
    const queryConditions = [
      { visibility: 'published' },
      {
        $or: [
          { privacyLevel: 'public' },
          { user: req.user._id },
          { privacyLevel: 'friends', user: { $in: visibleFriends } },
        ],
      },
    ];
    if (blockedObjectIds.length > 0) queryConditions.push({ user: { $nin: blockedObjectIds } });
    if (reportedPostObjectIds.length > 0) queryConditions.push({ _id: { $nin: reportedPostObjectIds } });

    const posts = await Post.find({ $and: queryConditions })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('comments.user', 'name profilePicture')
      .lean();

    const comments = [];
    for (const p of posts) {
      const moderated = formatPostWithModeration(p, blockedIdSet, reportedCommentIdSet);
      for (const c of moderated.comments || []) {
        comments.push({ ...c, postId: p._id });
      }
    }

    res.json({ success: true, comments, total: comments.length });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching comments', error: error.message });
  }
};

// @desc    Add a comment
// @route   POST /api/posts/:id/comments
// @access  Private
export const addComment = async (req, res) => {
  try {
    const { text } = req.body;
    const post = await Post.findById(req.params.id);

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const comment = {
      user: req.user._id,
      text
    };

    post.comments.push(comment);
    await post.save();

    res.status(201).json(post.comments);
  } catch (error) {
    res.status(500).json({ message: 'Error adding comment', error: error.message });
  }
};

// @desc    Add a friend (For Testing)
// @route   POST /api/posts/friend/:id
// @access  Private
export const addFriend = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const friendId = req.params.id;

    if (!user.friends) {
      user.friends = [];
    }

    if (!user.friends.includes(friendId)) {
      user.friends.push(friendId);
      await user.save();
    }

    res.json({ message: 'Friend added', friends: user.friends });
  } catch (error) {
    res.status(500).json({ message: 'Error adding friend', error: error.message });
  }
};

// @desc    Send Friend Request
// @route   POST /api/posts/friend-request/send/:userId
// @access  Private
export const sendFriendRequest = async (req, res) => {
  try {
    const senderId = req.user._id;
    const receiverId = req.params.userId;

    if (senderId.toString() === receiverId.toString()) {
      return res.status(400).json({ message: 'You cannot send a friend request to yourself' });
    }

    const isBlocked = await BlockedUser.exists({
      $or: [
        { user_id: senderId, blocked_user_id: receiverId },
        { user_id: receiverId, blocked_user_id: senderId },
      ],
    });
    if (isBlocked) {
      return res.status(403).json({ message: 'Unable to send friend request due to block settings' });
    }

    // Check if they are already friends
    const sender = await User.findById(senderId);
    if (sender.friends && sender.friends.includes(receiverId)) {
      return res.status(400).json({ message: 'You are already friends' });
    }

    // Check if request already exists
    const existingRequest = await FriendRequest.findOne({
      $or: [
        { sender: senderId, receiver: receiverId },
        { sender: receiverId, receiver: senderId }
      ],
      status: 'pending'
    });

    if (existingRequest) {
      return res.status(400).json({ message: 'Friend request already exists' });
    }

    const newRequest = new FriendRequest({
      sender: senderId,
      receiver: receiverId
    });

    await newRequest.save();

    res.status(201).json({ message: 'Friend request sent', request: newRequest });
  } catch (error) {
    res.status(500).json({ message: 'Error sending friend request', error: error.message });
  }
};

// @desc    Accept Friend Request
// @route   POST /api/posts/friend-request/accept/:requestId
// @access  Private
export const acceptFriendRequest = async (req, res) => {
  try {
    const request = await FriendRequest.findById(req.params.requestId);

    if (!request) {
      return res.status(404).json({ message: 'Friend request not found' });
    }

    if (request.receiver.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to accept this request' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ message: 'Request is already processed' });
    }

    request.status = 'accepted';
    await request.save();

    // Add to each other's friends list
    await User.findByIdAndUpdate(request.sender, { $addToSet: { friends: request.receiver } });
    await User.findByIdAndUpdate(request.receiver, { $addToSet: { friends: request.sender } });

    res.json({ message: 'Friend request accepted' });
  } catch (error) {
    res.status(500).json({ message: 'Error accepting friend request', error: error.message });
  }
};

// @desc    Reject Friend Request
// @route   POST /api/posts/friend-request/reject/:requestId
// @access  Private
export const rejectFriendRequest = async (req, res) => {
  try {
    const request = await FriendRequest.findById(req.params.requestId);

    if (!request) {
      return res.status(404).json({ message: 'Friend request not found' });
    }

    if (request.receiver.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to reject this request' });
    }

    if (request.status !== 'pending') {
      return res.status(400).json({ message: 'Request is already processed' });
    }

    request.status = 'rejected';
    await request.save();

    res.json({ message: 'Friend request rejected' });
  } catch (error) {
    res.status(500).json({ message: 'Error rejecting friend request', error: error.message });
  }
};

// @desc    Get Pending Friend Requests
// @route   GET /api/posts/friend-request/pending
// @access  Private
export const getPendingRequests = async (req, res) => {
  try {
    const { blockedObjectIds } = await getModerationFiltersForUser(req.user._id);
    const requests = await FriendRequest.find({
      receiver: req.user._id,
      status: 'pending',
      ...(blockedObjectIds.length > 0 ? { sender: { $nin: blockedObjectIds } } : {}),
    }).populate('sender', 'name profilePicture');

    res.json(requests);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching pending requests', error: error.message });
  }
};
