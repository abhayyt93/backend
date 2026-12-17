import Partner from '../models/Partner.js';
import { sendPartnerInquiryAlertEmail } from '../config/emailService.js';

const PARTNER_STATUSES = ['Pending', 'Under Review', 'Contacted', 'Approved', 'Rejected', 'Closed'];

const pickFirstValue = (body, keys) => {
  for (const key of keys) {
    const val = body[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
};

// Normalize & validate phone number (normalizes 12-digit 91XXXXXXXXXX to 10 digits; allows 7-15 digits globally)
const normalizeAndValidatePhone = (rawPhone, country = '') => {
  if (!rawPhone || (typeof rawPhone !== 'string' && typeof rawPhone !== 'number')) {
    return { isValid: false, message: 'Phone number is required' };
  }

  let cleaned = String(rawPhone).replace(/[^\d]/g, '').trim();
  const normalizedCountry = String(country || '').trim().toLowerCase();
  const isIndia = !normalizedCountry || normalizedCountry === 'india' || normalizedCountry === 'in';

  // Strip India country code 91 when 12 digits
  if (isIndia && cleaned.length === 12 && cleaned.startsWith('91')) {
    cleaned = cleaned.slice(2);
  }

  // Strip leading 0 on 11-digit Indian local numbers (e.g. 09876543210)
  if (isIndia && cleaned.length === 11 && cleaned.startsWith('0') && /^[6-9]/.test(cleaned.slice(1))) {
    cleaned = cleaned.slice(1);
  }

  if (cleaned.length < 7 || cleaned.length > 15) {
    return {
      isValid: false,
      message: 'Please enter a valid phone number (7 to 15 digits)'
    };
  }

  if (isIndia && cleaned.length === 10 && !/^[6-9]\d{9}$/.test(cleaned)) {
    return {
      isValid: false,
      message: 'Please enter a valid 10-digit Indian mobile number'
    };
  }

  return { isValid: true, phone: cleaned };
};

const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const KNOWN_FIELD_ALIASES = new Set([
  'name', 'fullName', 'full_name', 'contactName', 'contact_name', 'userName', 'username', 'firstName', 'first_name', 'lastName', 'last_name',
  'phoneNumber', 'phone_number', 'phone', 'mobile', 'mobileNumber', 'mobile_number', 'contact', 'contactNumber', 'contact_number', 'whatsapp', 'whatsappNumber',
  'email', 'emailAddress', 'email_address', 'workEmail', 'work_email', 'businessEmail', 'business_email',
  'companyName', 'company_name', 'company', 'businessName', 'business_name', 'organization', 'organizationName', 'organization_name', 'brandName', 'brand_name', 'clinicName', 'clinic_name', 'firmName', 'firm_name',
  'partnerType', 'partner_type', 'partnershipType', 'partnership_type', 'type', 'category', 'businessType', 'business_type', 'interest', 'inquiryType', 'inquiry_type', 'role',
  'city', 'town',
  'state', 'region', 'province',
  'country', 'countryName', 'country_name',
  'pincode', 'pinCode', 'pin_code', 'zip', 'zipCode', 'zip_code', 'postalCode', 'postal_code',
  'website', 'websiteUrl', 'website_url', 'url',
  'gstNumber', 'gst_number', 'gst', 'gstin',
  'message', 'notes', 'description', 'query', 'comments', 'comment', 'requirements', 'remarks', 'about',
  'source', 'status', 'adminNotes', 'ipAddress', '__proto__', 'constructor', 'prototype'
]);

const extractExtraFields = (body) => {
  const extra = {};
  for (const [key, val] of Object.entries(body || {})) {
    if (KNOWN_FIELD_ALIASES.has(key)) continue;
    if (val === undefined || val === null || String(val).trim() === '') continue;
    if (typeof val === 'object' && !Array.isArray(val)) {
      extra[key] = JSON.stringify(val).slice(0, 500);
    } else if (Array.isArray(val)) {
      extra[key] = val.map((item) => String(item).trim()).filter(Boolean).slice(0, 20);
    } else {
      extra[key] = String(val).trim().slice(0, 500);
    }
  }
  return extra;
};

const formatPartnerResponse = (partner) => ({
  id: partner._id,
  _id: partner._id,
  name: partner.name,
  phoneNumber: partner.phoneNumber,
  mobile: partner.phoneNumber,
  phone: partner.phoneNumber,
  email: partner.email,
  companyName: partner.companyName,
  partnerType: partner.partnerType,
  city: partner.city,
  state: partner.state,
  country: partner.country,
  pincode: partner.pincode,
  zipCode: partner.pincode,
  website: partner.website,
  gstNumber: partner.gstNumber,
  message: partner.message,
  attachments: partner.attachments || [],
  extraFields: partner.extraFields || {},
  status: partner.status,
  adminNotes: partner.adminNotes,
  source: partner.source,
  createdAt: partner.createdAt,
  updatedAt: partner.updatedAt
});

const buildAdminPartnerQuery = (queryParams) => {
  const query = {};

  if (queryParams.search && typeof queryParams.search === 'string') {
    const searchStr = queryParams.search.trim();
    if (searchStr) {
      const safeSearch = searchStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { phoneNumber: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { companyName: { $regex: safeSearch, $options: 'i' } },
        { city: { $regex: safeSearch, $options: 'i' } },
        { state: { $regex: safeSearch, $options: 'i' } },
        { country: { $regex: safeSearch, $options: 'i' } },
        { pincode: { $regex: safeSearch, $options: 'i' } },
        { partnerType: { $regex: safeSearch, $options: 'i' } }
      ];
    }
  }

  if (queryParams.status && typeof queryParams.status === 'string') {
    query.status = queryParams.status.trim();
  }

  if (queryParams.partnerType && typeof queryParams.partnerType === 'string') {
    const safeType = queryParams.partnerType.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (safeType) {
      query.partnerType = { $regex: safeType, $options: 'i' };
    }
  }

  if (queryParams.startDate || queryParams.endDate) {
    query.createdAt = {};
    if (queryParams.startDate) query.createdAt.$gte = new Date(queryParams.startDate);
    if (queryParams.endDate) query.createdAt.$lte = new Date(queryParams.endDate);
  }

  return query;
};

// @desc    Public Partner Form Submission
// @route   POST /api/partners
// @access  Public (Rate-limited)
export const createPartnerInquiry = async (req, res, next) => {
  try {
    const body = req.body || {};

    let rawName = pickFirstValue(body, [
      'name', 'fullName', 'full_name', 'contactName', 'contact_name', 'userName', 'username'
    ]);
    if (!rawName) {
      const firstName = pickFirstValue(body, ['firstName', 'first_name']);
      const lastName = pickFirstValue(body, ['lastName', 'last_name']);
      rawName = [firstName, lastName].filter(Boolean).join(' ').trim();
    }

    if (!rawName) {
      return res.status(400).json({
        success: false,
        message: 'Name is required'
      });
    }

    if (rawName.length < 2 || rawName.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Name must be between 2 and 100 characters'
      });
    }

    const rawPhone = pickFirstValue(body, [
      'phoneNumber', 'phone_number', 'phone', 'mobile', 'mobileNumber', 'mobile_number',
      'contact', 'contactNumber', 'contact_number', 'whatsapp', 'whatsappNumber'
    ]);
    const rawEmail = pickFirstValue(body, [
      'email', 'emailAddress', 'email_address', 'workEmail', 'work_email', 'businessEmail', 'business_email'
    ]).toLowerCase();
    const city = pickFirstValue(body, ['city', 'town']);
    const state = pickFirstValue(body, ['state', 'region', 'province']);
    const country = pickFirstValue(body, ['country', 'countryName', 'country_name']);
    const pincode = pickFirstValue(body, ['zipCode', 'zip_code', 'pincode', 'pinCode', 'pin_code', 'zip', 'postalCode', 'postal_code']);

    if (!city) {
      return res.status(400).json({ success: false, message: 'City is required' });
    }
    if (!state) {
      return res.status(400).json({ success: false, message: 'State is required' });
    }
    if (!country) {
      return res.status(400).json({ success: false, message: 'Country is required' });
    }
    if (!pincode) {
      return res.status(400).json({ success: false, message: 'Zip Code is required' });
    }
    if (!rawEmail) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }
    if (!isValidEmail(rawEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address'
      });
    }
    if (!rawPhone) {
      return res.status(400).json({ success: false, message: 'Phone number is required' });
    }

    const phoneCheck = normalizeAndValidatePhone(rawPhone, country);
    if (!phoneCheck.isValid) {
      return res.status(400).json({
        success: false,
        message: phoneCheck.message
      });
    }
    const normalizedPhone = phoneCheck.phone;

    // Duplicate check against active partner applications
    const duplicateOr = [];
    if (normalizedPhone) duplicateOr.push({ phoneNumber: normalizedPhone });
    if (rawEmail) duplicateOr.push({ email: rawEmail });

    const existingPartner = duplicateOr.length > 0
      ? await Partner.findOne({
          $or: duplicateOr,
          status: { $in: ['Pending', 'Under Review', 'Contacted'] }
        }).sort({ createdAt: -1 })
      : null;

    if (existingPartner) {
      return res.status(200).json({
        success: true,
        message: 'Thank you! Your partner application has already been received. Our team will contact you soon.',
        isDuplicate: true,
        partner: formatPartnerResponse(existingPartner)
      });
    }

    const companyName = pickFirstValue(body, [
      'companyName', 'company_name', 'company', 'businessName', 'business_name',
      'organization', 'organizationName', 'organization_name', 'brandName', 'brand_name',
      'clinicName', 'clinic_name', 'firmName', 'firm_name'
    ]);
    const partnerType = pickFirstValue(body, [
      'partnerType', 'partner_type', 'partnershipType', 'partnership_type',
      'type', 'category', 'businessType', 'business_type', 'interest', 'inquiryType', 'inquiry_type', 'role'
    ]) || 'General';
    const website = pickFirstValue(body, ['website', 'websiteUrl', 'website_url', 'url']);
    const gstNumber = pickFirstValue(body, ['gstNumber', 'gst_number', 'gst', 'gstin']).toUpperCase();
    const message = pickFirstValue(body, [
      'message', 'notes', 'description', 'query', 'comments', 'comment', 'requirements', 'remarks', 'about'
    ]);
    const source = pickFirstValue(body, ['source']) || 'website';

    const uploadedFiles = req.files && req.files.length > 0
      ? req.files
      : (req.file ? [req.file] : []);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const attachments = uploadedFiles.map((file) => `${baseUrl}/uploads/${file.filename}`);

    const clientIp =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      '';

    const extraFields = extractExtraFields(body);

    const newPartner = await Partner.create({
      name: rawName,
      phoneNumber: normalizedPhone,
      email: rawEmail,
      companyName,
      partnerType,
      city,
      state,
      country,
      pincode,
      website,
      gstNumber,
      message,
      attachments,
      extraFields,
      source,
      ipAddress: clientIp
    });

    // Notify admin via email (non-blocking) and Socket.io if connected
    sendPartnerInquiryAlertEmail(newPartner);

    const io = req.app.get('io');
    if (io) {
      io.emit('new_partner_inquiry', formatPartnerResponse(newPartner));
    }

    return res.status(201).json({
      success: true,
      message: 'Thank you! Your partner application has been submitted successfully. Our team will contact you soon.',
      isDuplicate: false,
      partner: formatPartnerResponse(newPartner)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get Partner Inquiries for Admin (with pagination, search & filters)
// @route   GET /api/admin/partners
// @access  Private/Admin
export const getAdminPartners = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const query = buildAdminPartnerQuery(req.query);
    const total = await Partner.countDocuments(query);
    const partners = await Partner.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const formatted = partners.map(formatPartnerResponse);

    return res.status(200).json({
      success: true,
      total,
      page,
      pages: Math.ceil(total / limit) || 1,
      limit,
      count: formatted.length,
      partners: formatted,
      data: formatted
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get Partner Inquiries Summary Counts for Admin Dashboard/Badges
// @route   GET /api/admin/partners/stats
// @access  Private/Admin
export const getAdminPartnerStats = async (req, res, next) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [total, todayCount, grouped] = await Promise.all([
      Partner.countDocuments({}),
      Partner.countDocuments({ createdAt: { $gte: startOfToday } }),
      Partner.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ])
    ]);

    const byStatus = {};
    for (const status of PARTNER_STATUSES) {
      byStatus[status] = 0;
    }
    for (const item of grouped) {
      if (item._id) {
        byStatus[item._id] = item.count;
      }
    }

    return res.status(200).json({
      success: true,
      total,
      todayCount,
      pendingCount: byStatus.Pending || 0,
      byStatus
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Export Partner Inquiries as CSV for Admin
// @route   GET /api/admin/partners/export
// @access  Private/Admin
export const exportAdminPartners = async (req, res, next) => {
  try {
    const query = buildAdminPartnerQuery(req.query);
    const partners = await Partner.find(query).sort({ createdAt: -1 });

    const escapeCsv = (field) => {
      if (field === null || field === undefined) return '""';
      const str = String(field).replace(/"/g, '""');
      return `"${str}"`;
    };

    const headers = [
      'ID', 'Name', 'Phone Number', 'Email', 'Company Name',
      'Partner Type', 'City', 'State', 'Country', 'Zip Code', 'Website',
      'GST Number', 'Message', 'Status', 'Admin Notes', 'Created At'
    ];

    const rows = partners.map((p) => [
      escapeCsv(p._id),
      escapeCsv(p.name),
      escapeCsv(p.phoneNumber || ''),
      escapeCsv(p.email || ''),
      escapeCsv(p.companyName || ''),
      escapeCsv(p.partnerType || 'General'),
      escapeCsv(p.city || ''),
      escapeCsv(p.state || ''),
      escapeCsv(p.country || ''),
      escapeCsv(p.pincode || ''),
      escapeCsv(p.website || ''),
      escapeCsv(p.gstNumber || ''),
      escapeCsv(p.message || ''),
      escapeCsv(p.status || 'Pending'),
      escapeCsv(p.adminNotes || ''),
      escapeCsv(p.createdAt ? new Date(p.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '')
    ].join(','));

    const csvContent = [headers.join(','), ...rows].join('\r\n');
    const fileName = `partners_export_${new Date().toISOString().slice(0, 10)}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    return res.status(200).send(csvContent);
  } catch (error) {
    next(error);
  }
};

// @desc    Get Single Partner Inquiry by ID
// @route   GET /api/admin/partners/:id
// @access  Private/Admin
export const getPartnerById = async (req, res, next) => {
  try {
    const partner = await Partner.findById(req.params.id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner inquiry not found' });
    }
    const formatted = formatPartnerResponse(partner);
    return res.status(200).json({ success: true, partner: formatted, data: formatted });
  } catch (error) {
    next(error);
  }
};

// @desc    Update Partner Inquiry (Status, Admin Notes, or Details)
// @route   PUT /api/admin/partners/:id or PATCH /api/admin/partners/:id
// @access  Private/Admin
export const updateAdminPartner = async (req, res, next) => {
  try {
    const partner = await Partner.findById(req.params.id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner inquiry not found' });
    }

    const { status, adminNotes, notes, name, email, companyName, partnerType, city, state, country, pincode, zipCode, website, gstNumber, message } = req.body;

    if (status) {
      if (!PARTNER_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status. Allowed values: ${PARTNER_STATUSES.join(', ')}`
        });
      }
      partner.status = status;
    }

    if (adminNotes !== undefined) {
      partner.adminNotes = String(adminNotes).trim();
    } else if (notes !== undefined) {
      partner.adminNotes = String(notes).trim();
    }

    if (name) partner.name = String(name).trim();
    if (email !== undefined) {
      const cleanedEmail = String(email).trim().toLowerCase();
      if (cleanedEmail && !isValidEmail(cleanedEmail)) {
        return res.status(400).json({ success: false, message: 'Invalid email address' });
      }
      partner.email = cleanedEmail;
    }

    const newPhone = req.body.phoneNumber || req.body.mobile || req.body.phone;
    if (newPhone) {
      const phoneCheck = normalizeAndValidatePhone(newPhone, country !== undefined ? country : partner.country);
      if (!phoneCheck.isValid) {
        return res.status(400).json({ success: false, message: phoneCheck.message });
      }
      partner.phoneNumber = phoneCheck.phone;
    }

    if (companyName !== undefined) partner.companyName = String(companyName).trim();
    if (partnerType !== undefined) partner.partnerType = String(partnerType).trim();
    if (city !== undefined) partner.city = String(city).trim();
    if (state !== undefined) partner.state = String(state).trim();
    if (country !== undefined) partner.country = String(country).trim();
    if (zipCode !== undefined) partner.pincode = String(zipCode).trim();
    else if (pincode !== undefined) partner.pincode = String(pincode).trim();
    if (website !== undefined) partner.website = String(website).trim();
    if (gstNumber !== undefined) partner.gstNumber = String(gstNumber).trim().toUpperCase();
    if (message !== undefined) partner.message = String(message).trim();

    const updated = await partner.save();

    return res.status(200).json({
      success: true,
      message: 'Partner inquiry updated successfully',
      partner: formatPartnerResponse(updated)
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete Partner Inquiry
// @route   DELETE /api/admin/partners/:id
// @access  Private/Admin
export const deleteAdminPartner = async (req, res, next) => {
  try {
    const partner = await Partner.findByIdAndDelete(req.params.id);
    if (!partner) {
      return res.status(404).json({ success: false, message: 'Partner inquiry not found' });
    }

    return res.status(200).json({
      success: true,
      message: 'Partner inquiry deleted successfully'
    });
  } catch (error) {
    next(error);
  }
};
