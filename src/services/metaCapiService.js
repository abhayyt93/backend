import crypto from 'crypto';
import axios from 'axios';

const DEFAULT_GRAPH_VERSION = 'v21.0';
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

/**
 * Normalize and SHA-256 hash a string per Meta CAPI guidelines.
 * Returns undefined if the input is empty. Passes through already-hashed 64-char hex values.
 */
export const sha256 = (value) => {
  if (value === undefined || value === null) return undefined;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return undefined;
  if (SHA256_HEX_REGEX.test(normalized)) return normalized;
  return crypto.createHash('sha256').update(normalized).digest('hex');
};

/**
 * Normalize a phone number to digits-only with country code (defaults to 91 for 10-digit Indian numbers).
 */
export const normalizePhone = (phone) => {
  if (!phone) return undefined;
  const raw = String(phone).trim();
  if (SHA256_HEX_REGEX.test(raw)) return raw.toLowerCase();
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) return undefined;
  if (digits.length === 10) return `91${digits}`;
  return digits;
};

/**
 * Extract the client IP address from an Express request.
 */
export const extractClientIp = (req) => {
  if (!req) return undefined;
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || undefined;
};

/**
 * Extract a named cookie from the raw Cookie header without requiring cookie-parser.
 */
export const extractCookie = (req, cookieName) => {
  const cookieHeader = req?.headers?.cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string') return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      const val = part.slice(idx + 1).trim();
      return val ? decodeURIComponent(val) : undefined;
    }
  }
  return undefined;
};

/**
 * Extract Meta browser tracking context (_fbp, _fbc, eventSourceUrl, clientIp, clientUserAgent) from a request.
 */
export const extractMetaTrackingFromRequest = (req) => {
  if (!req) return {};
  const body = req.body || {};
  const fbp = body.fbp || body._fbp || body.user_data?.fbp || body.userData?.fbp || extractCookie(req, '_fbp');
  const fbc = body.fbc || body._fbc || body.user_data?.fbc || body.userData?.fbc || extractCookie(req, '_fbc');
  const eventSourceUrl = body.event_source_url || body.eventSourceUrl || req.headers?.referer || req.headers?.origin;
  const clientIp = extractClientIp(req);
  const clientUserAgent = req.headers?.['user-agent'];

  const tracking = {};
  if (fbp) tracking.fbp = String(fbp).trim();
  if (fbc) tracking.fbc = String(fbc).trim();
  if (eventSourceUrl) tracking.eventSourceUrl = String(eventSourceUrl).trim();
  if (clientIp) tracking.clientIp = String(clientIp).trim();
  if (clientUserAgent) tracking.clientUserAgent = String(clientUserAgent).trim();
  return tracking;
};

const addHashed = (target, key, value) => {
  const hashed = sha256(value);
  if (hashed) target[key] = [hashed];
};

/**
 * Build Meta CAPI user_data object with SHA-256 hashed PII and unhashed browser identifiers.
 */
export const buildMetaUserData = (userData = {}, req = null, fallbackTracking = {}) => {
  const result = {};

  const email = userData.email || userData.em;
  const phone = userData.phone || userData.phoneNumber || userData.ph;
  const fullName = userData.fullName || userData.name;
  let firstName = userData.firstName || userData.fn;
  let lastName = userData.lastName || userData.ln;

  if (!firstName && fullName) {
    const parts = String(fullName).trim().split(/\s+/);
    firstName = parts[0];
    if (!lastName && parts.length > 1) {
      lastName = parts.slice(1).join(' ');
    }
  }

  addHashed(result, 'em', email);
  const normalizedPhone = normalizePhone(phone);
  addHashed(result, 'ph', normalizedPhone);
  addHashed(result, 'fn', firstName);
  addHashed(result, 'ln', lastName);
  addHashed(result, 'ct', userData.city || userData.ct);
  addHashed(result, 'st', userData.state || userData.st);
  addHashed(result, 'zp', userData.pincode || userData.zip || userData.zp);
  addHashed(result, 'country', userData.country || 'in');
  addHashed(result, 'external_id', userData.externalId || userData.external_id || userData.userId);

  const fbp = userData.fbp || userData._fbp || fallbackTracking.fbp || extractCookie(req, '_fbp');
  const fbc = userData.fbc || userData._fbc || fallbackTracking.fbc || extractCookie(req, '_fbc');
  const clientIp = userData.clientIp || userData.client_ip_address || extractClientIp(req) || fallbackTracking.clientIp;
  const clientUa =
    userData.clientUserAgent ||
    userData.client_user_agent ||
    req?.headers?.['user-agent'] ||
    fallbackTracking.clientUserAgent;

  if (fbp) result.fbp = String(fbp).trim();
  if (fbc) result.fbc = String(fbc).trim();
  if (clientIp) result.client_ip_address = String(clientIp).trim();
  if (clientUa) result.client_user_agent = String(clientUa).trim();

  return result;
};

/**
 * Send a single event to Meta Conversions API (CAPI).
 * Never throws: logs errors and returns { success: false, error } so caller flows are never blocked.
 */
export const sendMetaCapiEvent = async ({
  eventName,
  eventId,
  eventTime,
  eventSourceUrl,
  actionSource = 'website',
  userData = {},
  customData = {},
  req = null,
  fallbackTracking = {},
}) => {
  const pixelId = process.env.META_PIXEL_ID?.trim();
  const accessToken = process.env.META_CAPI_ACCESS_TOKEN?.trim();
  const testEventCode = process.env.META_TEST_EVENT_CODE?.trim();
  const apiVersion = process.env.META_GRAPH_API_VERSION?.trim() || DEFAULT_GRAPH_VERSION;

  if (!pixelId || !accessToken) {
    console.warn(`⚠️ [Meta CAPI] Skipping ${eventName}: META_PIXEL_ID or META_CAPI_ACCESS_TOKEN is not configured.`);
    return { success: false, skipped: true, reason: 'Missing META_PIXEL_ID or META_CAPI_ACCESS_TOKEN' };
  }

  if (!eventName) {
    return { success: false, error: 'eventName is required' };
  }

  const resolvedEventId = eventId || crypto.randomUUID();
  const resolvedSourceUrl =
    eventSourceUrl ||
    fallbackTracking.eventSourceUrl ||
    req?.headers?.referer ||
    req?.headers?.origin ||
    undefined;

  const eventPayload = {
    event_name: eventName,
    event_time: eventTime || Math.floor(Date.now() / 1000),
    action_source: actionSource,
    event_id: resolvedEventId,
    user_data: buildMetaUserData(userData, req, fallbackTracking),
  };

  if (resolvedSourceUrl) {
    eventPayload.event_source_url = resolvedSourceUrl;
  }

  if (customData && Object.keys(customData).length > 0) {
    eventPayload.custom_data = customData;
  }

  const body = { data: [eventPayload] };
  if (testEventCode) {
    body.test_event_code = testEventCode;
  }

  const url = `https://graph.facebook.com/${apiVersion}/${pixelId}/events`;

  try {
    const response = await axios.post(url, body, {
      params: { access_token: accessToken },
      timeout: 5000,
    });

    console.log(`✅ [Meta CAPI] Sent ${eventName} (event_id=${resolvedEventId})`, response.data);
    return {
      success: true,
      event_id: resolvedEventId,
      metaResponse: response.data,
    };
  } catch (error) {
    const errDetail = error.response?.data || error.message;
    console.error(`❌ [Meta CAPI] Failed ${eventName} (event_id=${resolvedEventId}):`, errDetail);
    return {
      success: false,
      event_id: resolvedEventId,
      error: errDetail,
    };
  }
};

/**
 * Build deterministic event_id for an order's Purchase event.
 */
export const getOrderMetaEventId = (order) => `order_${order._id.toString()}`;

/**
 * Fire a Meta CAPI Purchase event for a confirmed order and mark order.metaPurchaseSent = true.
 * Safe and idempotent: skips if order.metaPurchaseSent is already true.
 */
export const sendOrderPurchaseEvent = async (order, { user = null, address = null, req = null } = {}) => {
  if (!order) return { success: false, skipped: true, reason: 'Order missing' };

  const eventId = getOrderMetaEventId(order);
  if (order.metaPurchaseSent) {
    return { success: true, alreadySent: true, event_id: eventId };
  }

  const items = Array.isArray(order.items) ? order.items : [];
  const contentIds = items
    .map((item) => {
      if (item?.product?._id) return item.product._id.toString();
      if (item?.product) return item.product.toString();
      return null;
    })
    .filter(Boolean);

  const numItems = items.reduce((sum, item) => sum + Number(item?.qty || 1) + Number(item?.freeQty || 0), 0);

  const userData = {
    email: order.userEmail || user?.email,
    phone: address?.phoneNumber || user?.phoneNumber,
    fullName: address?.fullName || order.userName || user?.name,
    city: address?.city,
    state: address?.state,
    pincode: address?.pincode,
    country: 'in',
    externalId: order.user ? order.user.toString() : user?._id?.toString(),
  };

  const customData = {
    currency: 'INR',
    value: Number(order.amount || 0),
    order_id: order._id.toString(),
    content_type: 'product',
    num_items: numItems,
  };
  if (contentIds.length > 0) {
    customData.content_ids = contentIds;
  }

  const result = await sendMetaCapiEvent({
    eventName: 'Purchase',
    eventId,
    eventSourceUrl: order.metaTracking?.eventSourceUrl,
    actionSource: 'website',
    userData,
    customData,
    req,
    fallbackTracking: order.metaTracking || {},
  });

  if (result.success) {
    try {
      order.metaPurchaseSent = true;
      await order.save();
    } catch (saveErr) {
      console.error(`⚠️ [Meta CAPI] Failed to persist metaPurchaseSent on order ${order._id}:`, saveErr.message);
    }
  }

  return result;
};
