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

const formatPartnerResponse = (partner) => {
  const zip = partner.zipCode || partner._doc?.pincode || '';
  return {
    id: partner._id,
    _id: partner._id,
    name: partner.name,
    companyName: partner.companyName || '',
    city: partner.city || '',
    state: partner.state || '',
    country: partner.country || '',
    zipCode: zip,
    pincode: zip,
    email: partner.email || '',
    phone: partner.phoneNumber || '',
    phoneNumber: partner.phoneNumber || '',
    mobile: partner.phoneNumber || '',
    status: partner.status,
    adminNotes: partner.adminNotes || '',
    createdAt: partner.createdAt,
    updatedAt: partner.updatedAt
  };
};

const buildAdminPartnerQuery = (queryParams) => {
  const query = {};

  if (queryParams.search && typeof queryParams.search === 'string') {
    const searchStr = queryParams.search.trim();
    if (searchStr) {
      const safeSearch = searchStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { companyName: { $regex: safeSearch, $options: 'i' } },
        { city: { $regex: safeSearch, $options: 'i' } },
        { state: { $regex: safeSearch, $options: 'i' } },
        { country: { $regex: safeSearch, $options: 'i' } },
        { zipCode: { $regex: safeSearch, $options: 'i' } },
        { pincode: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { phoneNumber: { $regex: safeSearch, $options: 'i' } }
      ];
    }
  }

  if (queryParams.status && typeof queryParams.status === 'string') {
    query.status = queryParams.status.trim();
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

    let name = pickFirstValue(body, [
      'name', 'fullName', 'full_name', 'contactName', 'contact_name', 'userName', 'username'
    ]);
    if (!name) {
      const firstName = pickFirstValue(body, ['firstName', 'first_name']);
      const lastName = pickFirstValue(body, ['lastName', 'last_name']);
      name = [firstName, lastName].filter(Boolean).join(' ').trim();
    }

    if (!name) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Name must be between 2 and 100 characters'
      });
    }

    const companyName = pickFirstValue(body, [
      'companyName', 'company_name', 'company', 'businessName', 'business_name',
      'organization', 'organizationName', 'organization_name', 'brandName', 'clinicName', 'firmName'
    ]);
    const city = pickFirstValue(body, ['city', 'town']);
    const state = pickFirstValue(body, ['state', 'region', 'province']);
    const country = pickFirstValue(body, ['country', 'countryName', 'country_name']);
    const zipCode = pickFirstValue(body, [
      'zipCode', 'zip_code', 'pincode', 'pinCode', 'pin_code', 'zip', 'postalCode', 'postal_code'
    ]);
    const email = pickFirstValue(body, [
      'email', 'emailAddress', 'email_address', 'workEmail', 'work_email', 'businessEmail', 'business_email'
    ]).toLowerCase();
    const rawPhone = pickFirstValue(body, [
      'phone', 'phoneNumber', 'phone_number', 'mobile', 'mobileNumber', 'mobile_number',
      'contact', 'contactNumber', 'contact_number', 'whatsapp', 'whatsappNumber'
    ]);

    if (!city) {
      return res.status(400).json({ success: false, message: 'City is required' });
    }
    if (!state) {
      return res.status(400).json({ success: false, message: 'State is required' });
    }
    if (!country) {
      return res.status(400).json({ success: false, message: 'Country is required' });
    }
    if (!zipCode) {
      return res.status(400).json({ success: false, message: 'Zip Code is required' });
    }
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address' });
    }
    if (!rawPhone) {
      return res.status(400).json({ success: false, message: 'Phone number is required' });
    }

    const phoneCheck = normalizeAndValidatePhone(rawPhone, country);
    if (!phoneCheck.isValid) {
      return res.status(400).json({ success: false, message: phoneCheck.message });
    }
    const phoneNumber = phoneCheck.phone;

    // Duplicate check against active partner applications
    const existingPartner = await Partner.findOne({
      $or: [{ phoneNumber }, { email }],
      status: { $in: ['Pending', 'Under Review', 'Contacted'] }
    }).sort({ createdAt: -1 });

    if (existingPartner) {
      return res.status(200).json({
        success: true,
        message: 'Thank you! Your partner application has already been received. Our team will contact you soon.',
        isDuplicate: true,
        partner: formatPartnerResponse(existingPartner)
      });
    }

    const clientIp =
      req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
      req.ip ||
      req.socket?.remoteAddress ||
      '';

    const newPartner = await Partner.create({
      name,
      companyName,
      city,
      state,
      country,
      zipCode,
      email,
      phoneNumber,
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
      'ID', 'Name', 'Company Name', 'City', 'State', 'Country',
      'Zip Code', 'Email', 'Phone', 'Status', 'Admin Notes', 'Created At'
    ];

    const rows = partners.map((p) => [
      escapeCsv(p._id),
      escapeCsv(p.name),
      escapeCsv(p.companyName || ''),
      escapeCsv(p.city || ''),
      escapeCsv(p.state || ''),
      escapeCsv(p.country || ''),
      escapeCsv(p.zipCode || p._doc?.pincode || ''),
      escapeCsv(p.email || ''),
      escapeCsv(p.phoneNumber || ''),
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
// @route   PUT /api/admin/partners/:id, PATCH /api/admin/partners/:id, PUT/PATCH /api/admin/partners/:id/status
// @access  Private/Admin
export const updateAdminPartner = async (req, res, next) => {
  try {
    const existing = await Partner.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Partner inquiry not found' });
    }

    const body = req.body || {};
    const status = body.status || body.partnerStatus;
    const adminNotes = body.adminNotes !== undefined
      ? body.adminNotes
      : (body.admin_notes !== undefined ? body.admin_notes : body.notes);

    const updates = {};

    // Backfill legacy documents that stored `pincode` before rename to `zipCode`
    if (!existing.zipCode && existing._doc?.pincode) {
      updates.zipCode = String(existing._doc.pincode).trim();
    }

    if (status !== undefined && String(status).trim() !== '') {
      const normalizedStatus = String(status).trim();
      if (!PARTNER_STATUSES.includes(normalizedStatus)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status. Allowed values: ${PARTNER_STATUSES.join(', ')}`
        });
      }
      updates.status = normalizedStatus;
    }

    if (adminNotes !== undefined) {
      updates.adminNotes = String(adminNotes).trim();
    }

    if (body.name !== undefined && String(body.name).trim() !== '') {
      const trimmedName = String(body.name).trim();
      if (trimmedName.length < 2 || trimmedName.length > 100) {
        return res.status(400).json({ success: false, message: 'Name must be between 2 and 100 characters' });
      }
      updates.name = trimmedName;
    }
    if (body.companyName !== undefined) updates.companyName = String(body.companyName).trim();
    if (body.city !== undefined) updates.city = String(body.city).trim();
    if (body.state !== undefined) updates.state = String(body.state).trim();
    if (body.country !== undefined) updates.country = String(body.country).trim();

    if (body.zipCode !== undefined) {
      updates.zipCode = String(body.zipCode).trim();
    } else if (body.pincode !== undefined) {
      updates.zipCode = String(body.pincode).trim();
    }

    if (body.email !== undefined) {
      const cleanedEmail = String(body.email).trim().toLowerCase();
      if (!cleanedEmail || !isValidEmail(cleanedEmail)) {
        return res.status(400).json({ success: false, message: 'Invalid email address' });
      }
      updates.email = cleanedEmail;
    }

    const newPhone = body.phone || body.phoneNumber || body.mobile;
    if (newPhone) {
      const targetCountry = updates.country !== undefined ? updates.country : existing.country;
      const phoneCheck = normalizeAndValidatePhone(newPhone, targetCountry);
      if (!phoneCheck.isValid) {
        return res.status(400).json({ success: false, message: phoneCheck.message });
      }
      updates.phoneNumber = phoneCheck.phone;
    }

    const updated = await Partner.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true }
    );

    const formatted = formatPartnerResponse(updated);
    return res.status(200).json({
      success: true,
      message: 'Partner status updated successfully',
      partner: formatted,
      data: formatted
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
