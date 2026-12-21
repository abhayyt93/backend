import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Admin from '../models/Admin.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import Setting from '../models/Setting.js';
import Notification from '../models/Notification.js';
import { sendMulticastNotification } from '../config/firebase.js';
import { getBogoSettings, getProductBogoFields } from '../utils/bogoHelper.js';
import * as cheerio from 'cheerio';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

// Helper function to save a Base64 image string to disk
const saveBase64Image = (base64String, req) => {
  try {
    const matches = base64String.match(/^data:image\/(\w+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return base64String; // Return as-is if not valid base64 image
    }
    const ext = matches[1];
    const data = matches[2];
    const buffer = Buffer.from(data, 'base64');
    const filename = `product-${Date.now()}-${Math.floor(Math.random() * 1000)}.${ext}`;
    const uploadPath = path.join(process.cwd(), 'uploads', filename);
    fs.writeFileSync(uploadPath, buffer);
    const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
    return `${baseUrl}/uploads/${filename}`;
  } catch (err) {
    console.error("Error saving base64 image:", err.message);
    return base64String;
  }
};

// Helper function to download and save an image locally
const downloadAndSaveImage = async (imageUrl, req) => {
  if (!imageUrl || !imageUrl.startsWith('http')) return imageUrl;

  // Skip if it's already on our server
  const host = req.get('host');
  if (imageUrl.includes(host)) return imageUrl;

  try {
    const imageRes = await fetch(imageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (imageRes.ok) {
      const arrayBuffer = await imageRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      let ext = '.jpg';
      try {
        const urlObj = new URL(imageUrl);
        ext = path.extname(urlObj.pathname) || '.jpg';
      } catch (e) { }

      const filename = `product-${Date.now()}-${Math.floor(Math.random() * 1000)}${ext}`;
      const uploadPath = path.join(process.cwd(), 'uploads', filename);
      fs.writeFileSync(uploadPath, buffer);

      const reqHost = req.get('host');
        const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
        const baseUrl = `${reqProtocol}://${reqHost}`;
      return `${baseUrl}/uploads/${filename}`;
    }
  } catch (err) {
    console.error("Error downloading image:", err.message);
  }
  return imageUrl;
};

// Helper function to parse images from req.body (handles Array, JSON string, comma-separated string, single string)
const parseImagesField = (field) => {
  if (!field) return [];
  if (Array.isArray(field)) {
    return field.flatMap(item => parseImagesField(item));
  }
  if (typeof field === 'string') {
    const trimmed = field.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.flatMap(item => parseImagesField(item));
        }
      } catch (e) { }
    }
    if (trimmed.includes(',')) {
      return trimmed.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [trimmed];
  }
  return [];
};

// Helper function to extract URLs from req.files or req.file
const getUploadedFileUrls = (req) => {
  const reqHost = req.get('host');
  const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
  const baseUrl = `${reqProtocol}://${reqHost}`;
  const urls = [];
  if (req.files && Array.isArray(req.files) && req.files.length > 0) {
    req.files.forEach(file => {
      urls.push(`${baseUrl}/uploads/${file.filename}`);
    });
  } else if (req.file) {
    urls.push(`${baseUrl}/uploads/${req.file.filename}`);
  }
  return urls;
};

// Helper function to process an individual image string (base64 or remote URL)
const processImageString = async (imgStr, req) => {
  if (!imgStr || typeof imgStr !== 'string') return null;
  const trimmed = imgStr.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image')) {
    return saveBase64Image(trimmed, req);
  } else if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return await downloadAndSaveImage(trimmed, req);
  }
  return trimmed;
};

// Helper function to safely parse boolean values from various input types
const parseBoolean = (val, defaultVal = false) => {
  if (val === undefined || val === null) return defaultVal;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'on' || s === 'yes') return true;
    if (s === 'false' || s === '0' || s === 'off' || s === 'no') return false;
  }
  if (typeof val === 'number') return val === 1;
  return defaultVal;
};

// Helper function to dispatch push notification + DB notification when notify is ON
const sendProductNotification = async (product, actionType = 'created') => {
  try {
    const isNew = actionType === 'created';
    const title = isNew ? `✨ New Arrival: ${product.name}` : `📢 Product Update: ${product.name}`;
    const body = isNew
      ? `Check out our latest product "${product.name}" now available on Kosmico!`
      : `"${product.name}" details have been updated. Check it out now!`;
    const imageUrl = product.image || (Array.isArray(product.images) && product.images[0]) || '';

    // 1. Fetch active users
    const users = await User.find({ isBlocked: { $ne: true } }).select('_id fcmToken');
    if (users && users.length > 0) {
      // 2. Insert notifications in database
      const notifDocs = users.map(u => ({
        user: u._id,
        title,
        message: body,
        imageUrl,
        data: {
          type: 'product',
          productId: product._id ? product._id.toString() : ''
        }
      }));
      await Notification.insertMany(notifDocs);

      // 3. Dispatch FCM Push Notifications to active devices
      const tokens = users.map(u => u.fcmToken).filter(Boolean);
      if (tokens.length > 0) {
        const chunkSize = 500;
        for (let i = 0; i < tokens.length; i += chunkSize) {
          const chunk = tokens.slice(i, i + chunkSize);
          await sendMulticastNotification({
            tokens: chunk,
            title,
            body,
            imageUrl,
            data: {
              type: 'product',
              productId: product._id ? product._id.toString() : ''
            }
          });
        }
      }
    }
  } catch (err) {
    console.error("Error sending product notification:", err.message);
  }
};

// Helper function to notify users who specifically requested notifications for this product
const sendProductSubscribersNotification = async (product) => {
  try {
    if (!product.notifySubscribers || product.notifySubscribers.length === 0) return;

    const subscriberIds = product.notifySubscribers;
    const users = await User.find({ _id: { $in: subscriberIds }, isBlocked: { $ne: true } }).select('_id fcmToken');
    if (!users || users.length === 0) return;

    const title = `🎉 Now Available: ${product.name}!`;
    const body = `"${product.name}" is now available to order on Kosmico. Tap to buy now!`;
    const imageUrl = product.image || (Array.isArray(product.images) && product.images[0]) || '';

    // Insert DB notifications for subscribed users
    const notifDocs = users.map(u => ({
      user: u._id,
      title,
      message: body,
      imageUrl,
      data: {
        type: 'product',
        productId: product._id ? product._id.toString() : ''
      }
    }));
    await Notification.insertMany(notifDocs);

    // Send FCM push notifications
    const tokens = users.map(u => u.fcmToken).filter(Boolean);
    if (tokens.length > 0) {
      const chunkSize = 500;
      for (let i = 0; i < tokens.length; i += chunkSize) {
        const chunk = tokens.slice(i, i + chunkSize);
        await sendMulticastNotification({
          tokens: chunk,
          title,
          body,
          imageUrl,
          data: {
            type: 'product',
            productId: product._id ? product._id.toString() : ''
          }
        });
      }
    }
  } catch (err) {
    console.error("Error sending product subscriber notification:", err.message);
  }
};

// @desc    Fetch all products with filters
// @route   GET /api/products
// @access  Public
const getProducts = async (req, res, next) => {
  try {
    let isAdmin = false;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      try {
        const token = req.headers.authorization.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const admin = await Admin.findById(decoded.id);
        if (admin) isAdmin = true;
      } catch (e) { }
    }

    const { q, category, minPrice, maxPrice, rating, buy2Get1Free } = req.query;
    const { globalBogo, offerVisible } = await getBogoSettings();
    let query = {};
    if (!isAdmin) {
      query.visibility = { $ne: false }; // Only show visible products to non-admins
    }

    if (buy2Get1Free === 'true') {
      if (!offerVisible) {
        return res.json([]);
      }
      if (!globalBogo) {
        query.buy2Get1Free = true;
      }
      query.notify = { $ne: true };
    }

    // Search by name (keyword)
    if (q) {
      query.name = {
        $regex: q,
        $options: 'i',
      };
    }

    // Filter by category
    if (category && category.toLowerCase() !== 'all') {
      query.category = category;
    }

    // Filter by price range
    if (minPrice || maxPrice) {
      query.price = {};
      if (minPrice) query.price.$gte = Number(minPrice);
      if (maxPrice) query.price.$lte = Number(maxPrice);
    }

    // Filter by rating
    if (rating) {
      query.rating = { $gte: Number(rating) };
    }

    const products = await Product.find(query).lean();
    
    // Convert category IDs to Names for the User frontend
    const categories = await Category.find({});
    products.forEach(p => {
      p.stock = p.countInStock;
      p.notify = p.notify === true;
      p.notifyStatus = p.notify ? 'Notify' : 'No Notify';
      p.canBuy = !p.notify && p.countInStock > 0;
      p.isPurchasable = !p.notify && p.countInStock > 0;
      p.stockStatus = p.notify ? 'Notify' : (p.countInStock > 0 ? `In Stock (${p.countInStock})` : 'Out of Stock');
      p.id = p._id.toString();
      Object.assign(p, getProductBogoFields(p, globalBogo, offerVisible));
      if (!p.images || p.images.length === 0) {
        p.images = p.image ? [p.image] : [];
      }
      if (p.category && String(p.category).match(/^[0-9a-fA-F]{24}$/)) {
        const cat = categories.find(c => c._id.toString() === p.category);
        if (cat) {
          p.category = cat.name;
        }
      }
    });

    res.json(products);
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch single product
// @route   GET /api/products/:id
// @access  Public
const getProductById = async (req, res, next) => {
  try {
    let isAdmin = false;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      try {
        const token = req.headers.authorization.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const admin = await Admin.findById(decoded.id);
        if (admin) isAdmin = true;
      } catch (e) { }
    }

    const query = { _id: req.params.id };
    if (!isAdmin) {
      query.visibility = { $ne: false };
    }
    const product = await Product.findOne(query);
    if (product) {
      const { globalBogo, offerVisible } = await getBogoSettings();
      const prodObj = product.toObject ? product.toObject({ virtuals: true }) : product;
      prodObj.notify = prodObj.notify === true;
      prodObj.notifyStatus = prodObj.notify ? 'Notify' : 'No Notify';
      prodObj.canBuy = !prodObj.notify && prodObj.countInStock > 0;
      prodObj.isPurchasable = !prodObj.notify && prodObj.countInStock > 0;
      prodObj.stockStatus = prodObj.notify ? 'Notify' : (prodObj.countInStock > 0 ? `In Stock (${prodObj.countInStock})` : 'Out of Stock');
      Object.assign(prodObj, getProductBogoFields(prodObj, globalBogo, offerVisible));
      if (!prodObj.images || prodObj.images.length === 0) {
        prodObj.images = prodObj.image ? [prodObj.image] : [];
      }
      res.json(prodObj);
    } else {
      res.status(404);
      throw new Error('Product not found or hidden');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch product categories
// @route   GET /api/products/categories
// @access  Public
const getProductCategories = async (req, res, next) => {
  try {
    const categoryDocs = await Category.find({}).sort({ createdAt: -1 });
    const categoryNames = categoryDocs.map(c => c.name);

    const productCategories = await Product.distinct('category');

    const allCategories = [...new Set([...categoryNames, ...productCategories])];

    res.json(allCategories);
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch bestseller products
// @route   GET /api/products/bestsellers
// @access  Public
const getBestsellerProducts = async (req, res, next) => {
  try {
    const { globalBogo, offerVisible } = await getBogoSettings();
    // Top 5 visible products sorted by rating and numReviews
    const products = await Product.find({ visibility: { $ne: false } })
      .sort({ rating: -1, numReviews: -1 })
      .limit(5);

    const formatted = products.map((product) => {
      const prodObj = product.toObject ? product.toObject({ virtuals: true }) : product;
      Object.assign(prodObj, getProductBogoFields(prodObj, globalBogo, offerVisible));
      return prodObj;
    });

    res.json(formatted);
  } catch (error) {
    next(error);
  }
};

// @desc    Create a product
// @route   POST /api/products
// @access  Private/Admin
const createProduct = async (req, res, next) => {
  try {
    let { 
      name, 
      description, 
      price, 
      originalPrice, 
      image, 
      images, 
      category, 
      countInStock, 
      stock, 
      visibility,
      notify,
      buy2Get1Free,
      sendNotification,
      isNotify,
      productUrl, 
      keyBenefits, 
      ingredients, 
      highlights, 
      brand, 
      sku, 
      shelfLife, 
      madeIn 
    } = req.body;

    // Auto-extract data from URL if provided
    if (productUrl) {
      try {
        const response = await fetch(productUrl);
        const html = await response.text();
        const $ = cheerio.load(html);

        // Fallback extraction from meta tags
        const scrapedName = $('meta[property="og:title"]').attr('content') || $('title').text();
        const scrapedDesc = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content');
        const scrapedImage = $('meta[property="og:image"]').attr('content');

        // Extract price from common tags
        let scrapedPrice = $('meta[property="product:price:amount"]').attr('content') ||
          $('meta[property="og:price:amount"]').attr('content');

        // Use scraped data if not manually provided
        if (!name && scrapedName) name = scrapedName.trim();
        if (!description && scrapedDesc) description = scrapedDesc.trim();
        if (!image && !images && scrapedImage) image = scrapedImage;
        if (!price && scrapedPrice && !isNaN(Number(scrapedPrice))) price = Number(scrapedPrice);

      } catch (err) {
        console.error("Error scraping product URL:", err.message);
        // We continue with manual data even if scraping fails
      }
    }

    if (!name || !price || !category) {
      res.status(400);
      throw new Error('Please provide name, price, and category');
    }

    // Always store Category ID in the product
    let finalCategoryId = category;
    if (category && String(category).match(/^[0-9a-fA-F]{24}$/)) {
      const catDoc = await Category.findById(category);
      if (catDoc) {
        finalCategoryId = catDoc._id.toString();
      }
    } else {
      // It's a string name (like "Hair Oil"), find or create the category
      let catDoc = await Category.findOne({ name: { $regex: new RegExp(`^${category}$`, 'i') } });
      if (!catDoc) {
        res.status(400);
        throw new Error(`Category '${category}' not found. Please select an existing category.`);
      }
      finalCategoryId = catDoc._id.toString();
    }

    // Handle multiple uploaded files and/or body image inputs
    const uploadedUrls = getUploadedFileUrls(req);
    const bodyImagesList = parseImagesField(images);
    if (image && !bodyImagesList.includes(image)) {
      bodyImagesList.push(image);
    }

    const finalImages = [...uploadedUrls];
    for (const item of bodyImagesList) {
      const processed = await processImageString(item, req);
      if (processed && !finalImages.includes(processed)) {
        finalImages.push(processed);
      }
    }

    if (finalImages.length === 0) {
      finalImages.push('/images/sample.jpg');
    }

    const finalImage = finalImages[0];

    const notifyVal = notify !== undefined ? notify : (sendNotification !== undefined ? sendNotification : isNotify);
    const finalNotify = parseBoolean(notifyVal, false);

    const finalStock = countInStock !== undefined ? countInStock : (stock !== undefined ? stock : 0);
    const product = new Product({
      name,
      price,
      originalPrice: originalPrice || 0,
      description: description || '',
      image: finalImage,
      images: finalImages,
      category: finalCategoryId,
      countInStock: finalStock,
      visibility: visibility !== undefined ? parseBoolean(visibility, true) : true,
      notify: finalNotify,
      buy2Get1Free: buy2Get1Free !== undefined ? parseBoolean(buy2Get1Free, false) : false,
      keyBenefits: keyBenefits || [],
      ingredients: Array.isArray(ingredients) ? ingredients.join(', ') : (ingredients || ''),
      highlights: highlights || [],
      brand: brand || '',
      sku: sku || '',
      shelfLife: shelfLife || '',
      madeIn: madeIn || ''
    });

    const createdProduct = await product.save();

    // If notify was toggled ON, send broadcast push notification to users
    if (finalNotify) {
      sendProductNotification(createdProduct, 'created');
    }

    res.status(201).json(createdProduct);
  } catch (error) {
    next(error);
  }
};

// @desc    Extract data from a product URL
// @route   POST /api/products/admin/extract-url
// @access  Private/Admin
const extractProductData = async (req, res, next) => {
  try {
    const { productUrl } = req.body;
    if (!productUrl) {
      res.status(400);
      throw new Error('Product URL is required');
    }

    // Add User-Agent header to avoid bot blocking (like 403 Forbidden)
    const response = await fetch(productUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });

    if (!response.ok) {
      res.status(400);
      throw new Error(`Failed to fetch URL. Status: ${response.status}`);
    }

    let scrapedName = '';
    let scrapedDesc = '';
    let scrapedImage = '';
    let price = 0;

    const contentType = response.headers.get('content-type') || '';
    
    // Check if the URL is an image directly by inspecting headers
    if (contentType.includes('image')) {
      scrapedImage = productUrl;
    } else {
      // It's a product page, parse HTML
      const html = await response.text();
      const $ = cheerio.load(html);

      scrapedName = $('meta[property="og:title"]').attr('content') || $('title').text() || '';
      scrapedDesc = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content') || '';
      scrapedImage = $('meta[property="og:image"]').attr('content') || '';
      const scrapedPriceRaw = $('meta[property="product:price:amount"]').attr('content') || $('meta[property="og:price:amount"]').attr('content') || '0';

      if (scrapedPriceRaw && !isNaN(Number(scrapedPriceRaw))) {
        price = Number(scrapedPriceRaw);
      }
    }

    // If an image URL was found, download it to the server
    if (scrapedImage) {
      scrapedImage = await downloadAndSaveImage(scrapedImage, req);
    }

    res.json({
      name: scrapedName.trim(),
      description: scrapedDesc.trim(),
      image: scrapedImage,
      price: price
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch product reviews (with optional star filter & pagination)
// @route   GET /api/products/:id/reviews
// @access  Public
const getProductReviews = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id).lean();
    if (!product) {
      res.status(404);
      throw new Error('Product not found');
    }

    const { rating } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 10));

    // Fetch delivered user IDs for this product to compute accurate isVerifiedPurchase
    const deliveredOrders = await Order.find({
      'items.product': product._id,
      orderStatus: 'Delivered',
    })
      .select('user')
      .lean();
    const verifiedUserIds = new Set(deliveredOrders.map((o) => o.user?.toString()));

    let reviews = (product.reviews || []).map((r) => ({
      _id: r._id,
      name: r.name,
      rating: r.rating,
      title: r.title || '',
      comment: r.comment,
      images: Array.isArray(r.images) ? r.images : [],
      user: r.user,
      isVerifiedPurchase:
        r.isVerifiedPurchase === true || verifiedUserIds.has(r.user?.toString()),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

    // Optional star rating filter (1-5)
    if (rating !== undefined && rating !== '') {
      const targetRating = Number(rating);
      if (!Number.isNaN(targetRating)) {
        reviews = reviews.filter((r) => Math.round(r.rating) === targetRating);
      }
    }

    // Sort newest first
    reviews.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    const total = reviews.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const startIndex = (page - 1) * limit;
    const paginatedReviews = reviews.slice(startIndex, startIndex + limit);

    res.json({
      success: true,
      reviews: paginatedReviews,
      meta: {
        total,
        page,
        pages,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a new product review (supports up to 4 images + optional title)
// @route   POST /api/products/:id/reviews
// @access  Private
const createProductReview = async (req, res, next) => {
  try {
    const { rating, comment, title, images } = req.body;
    const product = await Product.findById(req.params.id);

    if (!product) {
      res.status(404);
      throw new Error('Product not found');
    }

    const numericRating = Number(rating);
    if (!numericRating || numericRating < 1 || numericRating > 5) {
      res.status(400);
      throw new Error('Valid rating between 1 and 5 is required');
    }

    if (!comment || !String(comment).trim()) {
      res.status(400);
      throw new Error('Review comment is required');
    }

    // 1. Check if user has a Delivered order for this product (Verified Purchase)
    const hasOrdered = await Order.findOne({
      user: req.user._id,
      'items.product': req.params.id,
      orderStatus: 'Delivered',
    }).lean();
    const isVerifiedPurchase = Boolean(hasOrdered);

    // 2. Collect up to 4 review images (uploaded multipart files and/or URLs)
    const uploadedUrls = getUploadedFileUrls(req);
    const bodyImages = parseImagesField(images);
    const finalImages = [...uploadedUrls];
    for (const img of bodyImages) {
      const processed = await processImageString(img, req);
      if (processed && !finalImages.includes(processed)) {
        finalImages.push(processed);
      }
    }
    const cappedImages = finalImages.slice(0, 4);

    // 3. Check if already reviewed -> update or add
    const alreadyReviewed = product.reviews.find(
      (r) => r.user.toString() === req.user._id.toString()
    );

    let savedReview;
    if (alreadyReviewed) {
      alreadyReviewed.rating = numericRating;
      alreadyReviewed.comment = String(comment).trim();
      if (title !== undefined) alreadyReviewed.title = String(title).trim();
      if (cappedImages.length > 0) alreadyReviewed.images = cappedImages;
      alreadyReviewed.isVerifiedPurchase = isVerifiedPurchase;
      savedReview = alreadyReviewed;
    } else {
      const review = {
        name: req.user.name,
        rating: numericRating,
        title: title ? String(title).trim() : '',
        comment: String(comment).trim(),
        images: cappedImages,
        isVerifiedPurchase,
        user: req.user._id,
      };
      product.reviews.push(review);
      savedReview = product.reviews[product.reviews.length - 1];
    }

    // 4. Recalculate average rating
    product.numReviews = product.reviews.length;
    product.rating =
      product.reviews.reduce((acc, item) => item.rating + acc, 0) /
      product.reviews.length;

    await product.save();
    res.status(201).json({
      success: true,
      message: 'Review saved successfully',
      review: {
        _id: savedReview._id,
        name: savedReview.name,
        rating: savedReview.rating,
        title: savedReview.title || '',
        comment: savedReview.comment,
        images: savedReview.images || [],
        isVerifiedPurchase: Boolean(savedReview.isVerifiedPurchase),
        user: savedReview.user,
        createdAt: savedReview.createdAt,
        updatedAt: savedReview.updatedAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Global reviews across all products
// @route   GET /api/reviews
// @access  Public
const getAllReviews = async (req, res, next) => {
  try {
    const { rating, sort = 'latest' } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 20));

    const products = await Product.find({
      visibility: { $ne: false },
      'reviews.0': { $exists: true },
    })
      .select('name image reviews')
      .lean();

    const deliveredOrders = await Order.find({ orderStatus: 'Delivered' })
      .select('user items.product')
      .lean();
    const verifiedPairs = new Set();
    for (const ord of deliveredOrders) {
      const uid = ord.user?.toString();
      for (const it of ord.items || []) {
        if (uid && it.product) {
          verifiedPairs.add(`${it.product.toString()}:${uid}`);
        }
      }
    }

    let allReviews = [];
    for (const prod of products) {
      const pid = prod._id.toString();
      const slug = (prod.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      for (const r of prod.reviews || []) {
        allReviews.push({
          _id: r._id,
          name: r.name,
          rating: r.rating,
          title: r.title || '',
          comment: r.comment,
          images: Array.isArray(r.images) ? r.images : [],
          user: r.user,
          isVerifiedPurchase:
            r.isVerifiedPurchase === true ||
            verifiedPairs.has(`${pid}:${r.user?.toString()}`),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          productId: pid,
          productName: prod.name,
          productSlug: slug,
          productImage: prod.image,
        });
      }
    }

    if (rating !== undefined && rating !== '') {
      const targetRating = Number(rating);
      if (!Number.isNaN(targetRating)) {
        allReviews = allReviews.filter((r) => Math.round(r.rating) === targetRating);
      }
    }

    if (sort === 'top') {
      allReviews.sort(
        (a, b) =>
          b.rating - a.rating ||
          new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
      );
    } else {
      allReviews.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }

    const total = allReviews.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const startIndex = (page - 1) * limit;
    const paginated = allReviews.slice(startIndex, startIndex + limit);

    res.json({
      success: true,
      reviews: paginated,
      meta: {
        total,
        page,
        pages,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update a product
// @route   PUT /api/products/admin/update-product/:id
// @access  Private/Admin
const updateProduct = async (req, res, next) => {
  try {
    const { 
      name, 
      price, 
      originalPrice, 
      description, 
      image, 
      images, 
      existingImages, 
      category, 
      countInStock, 
      stock, 
      visibility, 
      notify,
      sendNotification,
      isNotify,
      keyBenefits, 
      ingredients, 
      highlights, 
      brand, 
      sku, 
      shelfLife, 
      madeIn 
    } = req.body;

    const product = await Product.findById(req.params.id);

    if (product) {
      if (name !== undefined) product.name = name;
      if (price !== undefined) product.price = price;
      if (originalPrice !== undefined) product.originalPrice = originalPrice;
      if (description !== undefined) product.description = description;

      // Handle image updates (multiple files or multiple URLs)
      const uploadedUrls = getUploadedFileUrls(req);
      const hasUploadedFiles = uploadedUrls.length > 0;
      const hasImagesInBody = images !== undefined;
      const hasExistingImagesInBody = existingImages !== undefined;
      const hasSingleImageInBody = image !== undefined && image !== "";

      if (hasUploadedFiles || hasImagesInBody || hasExistingImagesInBody || hasSingleImageInBody) {
        let updatedImages = [];

        // Parse existingImages if sent
        const existingList = parseImagesField(existingImages);
        for (const item of existingList) {
          if (typeof item === 'string' && item.trim() && !updatedImages.includes(item.trim())) {
            updatedImages.push(item.trim());
          }
        }

        // Parse images if sent
        const bodyImagesList = parseImagesField(images);
        for (const item of bodyImagesList) {
          const processed = await processImageString(item, req);
          if (processed && !updatedImages.includes(processed)) {
            updatedImages.push(processed);
          }
        }

        // Add newly uploaded files
        for (const url of uploadedUrls) {
          if (!updatedImages.includes(url)) {
            updatedImages.push(url);
          }
        }

        // Single image fallback
        if (hasSingleImageInBody) {
          const processedSingle = await processImageString(image, req);
          if (processedSingle && !updatedImages.includes(processedSingle)) {
            if (updatedImages.length === 0) {
              updatedImages.push(processedSingle);
            }
          }
        }

        if (updatedImages.length > 0) {
          product.images = updatedImages;
          product.image = updatedImages[0];
        }
      } else {
        // Ensure existing product has consistent images array
        if (!product.images || product.images.length === 0) {
          if (product.image) {
            product.images = [product.image];
          }
        }
      }

      if (category !== undefined) {
        let finalCategoryId = category;
        if (category && String(category).match(/^[0-9a-fA-F]{24}$/)) {
          const catDoc = await Category.findById(category);
          if (catDoc) {
            finalCategoryId = catDoc._id.toString();
          }
        } else {
          // It's a string name, find or create
          let catDoc = await Category.findOne({ name: { $regex: new RegExp(`^${category}$`, 'i') } });
          if (!catDoc) {
            res.status(400);
            throw new Error(`Category '${category}' not found. Please select an existing category.`);
          }
          finalCategoryId = catDoc._id.toString();
        }
        product.category = finalCategoryId;
      }

      const finalStock = countInStock !== undefined ? countInStock : stock;
      if (finalStock !== undefined) product.countInStock = finalStock;

      if (visibility !== undefined) product.visibility = parseBoolean(visibility, product.visibility);
      if (req.body.buy2Get1Free !== undefined) {
        product.buy2Get1Free = parseBoolean(req.body.buy2Get1Free, product.buy2Get1Free);
      }

      // Handle notify switch (ON / OFF)
      const notifyVal = notify !== undefined ? notify : (sendNotification !== undefined ? sendNotification : isNotify);
      if (notifyVal !== undefined) {
        const newNotifyState = parseBoolean(notifyVal, product.notify);
        const wasOffNowOn = !product.notify && newNotifyState;
        product.notify = newNotifyState;

        // If notify turned ON, send update notification to users
        if (newNotifyState && (wasOffNowOn || parseBoolean(sendNotification, false))) {
          sendProductNotification(product, 'updated');
        }
      }

      if (keyBenefits !== undefined) product.keyBenefits = keyBenefits;
      if (ingredients !== undefined) product.ingredients = Array.isArray(ingredients) ? ingredients.join(', ') : String(ingredients);
      if (highlights !== undefined) product.highlights = highlights;
      if (brand !== undefined) product.brand = brand;
      if (sku !== undefined) product.sku = sku;
      if (shelfLife !== undefined) product.shelfLife = shelfLife;
      if (madeIn !== undefined) product.madeIn = madeIn;

      const updatedProduct = await product.save();
      res.json(updatedProduct);
    } else {
      res.status(404);
      throw new Error('Product not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a product
// @route   DELETE /api/products/admin/delete-product/:id
// @access  Private/Admin
const deleteProduct = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);

    if (product) {
      await Product.deleteOne({ _id: product._id });
      res.json({ message: 'Product removed' });
    } else {
      res.status(404);
      throw new Error('Product not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch all products for admin
// @route   GET /api/products/admin/list
// @access  Private/Admin
const getAdminProducts = async (req, res, next) => {
  try {
    const products = await Product.find({}).sort({ createdAt: -1 }).lean();
    const { globalBogo, offerVisible } = await getBogoSettings();

    // Attach categoryName for the frontend list view (leave category as ID for Edit form)
    const categories = await Category.find({});
    products.forEach(p => {
      p.stock = p.countInStock;
      p.notify = p.notify === true;
      p.notifyStatus = p.notify ? 'Notify' : 'No Notify';
      p.canBuy = !p.notify && p.countInStock > 0;
      p.isPurchasable = !p.notify && p.countInStock > 0;
      p.stockStatus = p.notify ? 'Notify' : (p.countInStock > 0 ? `In Stock (${p.countInStock})` : 'Out of Stock');
      p.id = p._id.toString();
      p.buy2Get1FreeProduct = Boolean(p.buy2Get1Free);
      Object.assign(p, getProductBogoFields(p, globalBogo, offerVisible));
      if (!p.images || p.images.length === 0) {
        p.images = p.image ? [p.image] : [];
      }
      if (p.category && String(p.category).match(/^[0-9a-fA-F]{24}$/)) {
        const cat = categories.find(c => c._id.toString() === p.category);
        if (cat) {
          p.categoryName = cat.name;
        }
      } else {
        p.categoryName = p.category;
      }
    });

    res.json(products);
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle product visibility
// @route   PUT /api/products/admin/toggle-visibility/:id
// @access  Private/Admin
const toggleProductVisibility = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);

    if (product) {
      product.visibility = product.visibility === false ? true : false;
      const updatedProduct = await product.save();

      res.status(200).json({
        success: true,
        message: `Product visibility changed to ${updatedProduct.visibility ? 'ON' : 'OFF'}`,
        visibility: updatedProduct.visibility,
        product: updatedProduct
      });
    } else {
      res.status(404);
      throw new Error('Product not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle product notify status (ON / OFF)
// @route   PUT /api/products/admin/toggle-notify/:id
// @access  Private/Admin
const toggleProductNotify = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);

    if (product) {
      const wasNotify = product.notify === true;
      // If client provided a specific state in body, use it; otherwise toggle
      if (req.body && req.body.notify !== undefined) {
        product.notify = parseBoolean(req.body.notify, !wasNotify);
      } else {
        product.notify = !wasNotify;
      }

      const updatedProduct = await product.save();

      // If toggled from ON to OFF (product is now available for purchase), notify subscribed users
      if (wasNotify && !updatedProduct.notify) {
        sendProductSubscribersNotification(updatedProduct);
      }

      const canBuy = !updatedProduct.notify && updatedProduct.countInStock > 0;
      const stockStatus = updatedProduct.notify ? 'Notify' : (updatedProduct.countInStock > 0 ? `In Stock (${updatedProduct.countInStock})` : 'Out of Stock');
      const notifyStatus = updatedProduct.notify ? 'Notify' : 'No Notify';

      res.status(200).json({
        success: true,
        message: updatedProduct.notify
          ? 'Product notify mode turned ON. Product cannot be purchased by users (users will see Notify).'
          : 'Product notify mode turned OFF. Users can now buy this product.',
        notify: updatedProduct.notify,
        notifyStatus,
        canBuy,
        isPurchasable: canBuy,
        stockStatus,
        product: updatedProduct
      });
    } else {
      res.status(404);
      throw new Error('Product not found');
    }
  } catch (error) {
    next(error);
  }
};

// @desc    User requests notification when product becomes available (Notify Me)
// @route   POST /api/products/:id/notify-me
// @access  Private
const requestProductNotification = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      res.status(404);
      throw new Error('Product not found');
    }

    const userId = req.user ? req.user._id : null;
    if (!userId) {
      res.status(401);
      throw new Error('Authentication required to request notification');
    }

    if (!product.notifySubscribers) {
      product.notifySubscribers = [];
    }

    const alreadySubscribed = product.notifySubscribers.some(
      subId => subId.toString() === userId.toString()
    );

    if (!alreadySubscribed) {
      product.notifySubscribers.push(userId);
      await product.save();
    }

    res.status(200).json({
      success: true,
      message: `You will be notified as soon as "${product.name}" is available for purchase!`,
      isSubscribed: true,
      productId: product._id,
      productName: product.name,
      notifyStatus: product.notify ? 'Notify' : 'No Notify',
      canBuy: !product.notify && product.countInStock > 0
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Upload product image(s)
// @route   POST /api/products/admin/upload-image (or /api/products/admin/upload-images)
// @access  Private/Admin
const uploadProductImage = async (req, res, next) => {
  try {
    const files = req.files && req.files.length > 0 ? req.files : (req.file ? [req.file] : []);
    if (files.length === 0) {
      res.status(400);
      throw new Error('Please upload at least one image file');
    }
    const reqHost = req.get('host');
    const reqProtocol = reqHost.includes('localhost') ? 'http' : 'https';
    const baseUrl = `${reqProtocol}://${reqHost}`;
    
    const imageUrls = files.map(file => `${baseUrl}/uploads/${file.filename}`);
    const imageUrl = imageUrls[0];

    res.json({ 
      success: true,
      message: `${imageUrls.length} image(s) uploaded successfully`,
      imageUrl,         // Primary image URL (backwards compatible)
      images: imageUrls,  // Array of all uploaded image URLs
      imageUrls: imageUrls
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get all products eligible for Buy 2 Get 1 Free section (User Side)
// @route   GET /api/products/buy-2-get-1
// @access  Public
const getBuy2Get1Products = async (req, res, next) => {
  try {
    const { globalBogo, offerVisible } = await getBogoSettings();
    if (!offerVisible) {
      return res.json({
        success: true,
        offerVisible: false,
        isOfferActive: false,
        sectionTitle: 'Buy 2 Get 1 Free',
        badgeText: '2 Pe 1 Free',
        offerCode: 'BUY2GET1',
        description: 'Select any product, add 2 quantity, and get 1 item FREE!',
        globalOfferEnabled: globalBogo,
        count: 0,
        products: [],
      });
    }

    const query = {
      visibility: { $ne: false },
      notify: { $ne: true },
    };
    if (!globalBogo) {
      query.buy2Get1Free = true;
    }

    const products = await Product.find(query).lean();
    const categories = await Category.find({});

    const formatted = products.map((p) => {
      p.stock = p.countInStock;
      p.notify = p.notify === true;
      p.canBuy = !p.notify && p.countInStock > 0;
      p.isPurchasable = !p.notify && p.countInStock > 0;
      p.canOrderWithOffer = !p.notify && p.countInStock >= 3;
      p.stockStatus = p.countInStock > 0 ? `In Stock (${p.countInStock})` : 'Out of Stock';
      p.id = p._id.toString();
      if (!p.images || p.images.length === 0) {
        p.images = p.image ? [p.image] : [];
      }
      if (p.category && String(p.category).match(/^[0-9a-fA-F]{24}$/)) {
        const cat = categories.find((c) => c._id.toString() === p.category);
        if (cat) p.category = cat.name;
      }
      Object.assign(p, getProductBogoFields(p, globalBogo, offerVisible));
      return p;
    });

    res.json({
      success: true,
      offerVisible: true,
      isOfferActive: formatted.length > 0,
      sectionTitle: 'Buy 2 Get 1 Free',
      badgeText: '2 Pe 1 Free',
      offerCode: 'BUY2GET1',
      description: 'Select any product, add 2 quantity, and get 1 item FREE!',
      globalOfferEnabled: globalBogo,
      count: formatted.length,
      products: formatted,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle Buy 2 Get 1 Free offer on an individual product (Admin)
// @route   PUT/PATCH/POST /api/products/admin/toggle-bogo/:id
// @access  Private/Admin
const toggleProductBogo = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      res.status(404);
      throw new Error('Product not found');
    }

    const rawVisible =
      req.body.buy2Get1Free ??
      req.body.offerVisible ??
      req.body.visible ??
      req.body.isVisible ??
      req.body.enabled;
    const rawHidden = req.body.isHidden ?? req.body.hidden ?? req.body.hide;

    if (rawVisible !== undefined) {
      product.buy2Get1Free = parseBoolean(rawVisible, !product.buy2Get1Free);
    } else if (rawHidden !== undefined) {
      product.buy2Get1Free = !parseBoolean(rawHidden, false);
    } else {
      product.buy2Get1Free = !product.buy2Get1Free;
    }

    const updatedProduct = await product.save();

    // If admin explicitly disables BOGO on an individual product, ensure store-wide override is off
    if (!updatedProduct.buy2Get1Free) {
      await Setting.updateMany({ buy2Get1FreeForAll: true }, { $set: { buy2Get1FreeForAll: false } });
    }

    res.json({
      success: true,
      message: `Buy 2 Get 1 Free ${updatedProduct.buy2Get1Free ? 'shown (enabled)' : 'hidden (disabled)'} for "${updatedProduct.name}"`,
      buy2Get1Free: updatedProduct.buy2Get1Free,
      offerVisible: updatedProduct.buy2Get1Free,
      isHidden: !updatedProduct.buy2Get1Free,
      product: updatedProduct,
    });
  } catch (error) {
    next(error);
  }
};

export {
  getProducts,
  getProductById,
  createProduct,
  extractProductData,
  getProductCategories,
  getBestsellerProducts,
  getProductReviews,
  createProductReview,
  updateProduct,
  deleteProduct,
  getAdminProducts,
  toggleProductVisibility,
  toggleProductNotify,
  requestProductNotification,
  uploadProductImage,
  getBuy2Get1Products,
  toggleProductBogo,
  getAllReviews
};
