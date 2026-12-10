import Razorpay from 'razorpay';

/**
 * Checks whether a Razorpay entity (payment, order, or refund) belongs to KreatoHub
 * so Kosmico does not process payments from a shared Razorpay merchant account.
 *
 * @param {object|null|undefined} entity - Razorpay payment, order, or refund entity.
 * @returns {boolean} True if the entity is tagged for KreatoHub.
 */
export function isKreatoHubEntity(entity) {
  if (!entity || typeof entity !== 'object') {
    return false;
  }

  const receipt = typeof entity.receipt === 'string' ? entity.receipt.trim().toLowerCase() : '';
  if (receipt.startsWith('receipt_kreatohub_')) {
    return true;
  }

  const description = typeof entity.description === 'string' ? entity.description.toLowerCase() : '';
  if (description.includes('kreatohub')) {
    return true;
  }

  const notes = entity.notes;
  if (notes && typeof notes === 'object' && !Array.isArray(notes)) {
    const appNote = typeof notes.app === 'string' ? notes.app.trim().toLowerCase() : '';
    const sourceNote = typeof notes.source === 'string' ? notes.source.trim().toLowerCase() : '';

    if (
      appNote === 'kreatohub pro' ||
      appNote.includes('kreatohub') ||
      sourceNote === 'kreatohub_android' ||
      sourceNote.includes('kreatohub')
    ) {
      return true;
    }

    const hasKreatoHubInAnyNote = Object.values(notes).some(
      (val) => typeof val === 'string' && val.toLowerCase().includes('kreatohub')
    );
    if (hasKreatoHubInAnyNote) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether a Razorpay webhook payload belongs to KreatoHub across payment,
 * order, or refund entities.
 *
 * @param {object|null|undefined} payload - Razorpay webhook `req.body.payload`.
 * @returns {boolean} True if the webhook event belongs to KreatoHub.
 */
export function isKreatoHubWebhookPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  return (
    isKreatoHubEntity(payload.payment?.entity) ||
    isKreatoHubEntity(payload.order?.entity) ||
    isKreatoHubEntity(payload.refund?.entity)
  );
}

/**
 * Fallback lookup against Razorpay Orders API when a payment webhook lacks
 * KreatoHub metadata on the payment entity itself (e.g., if checkout omitted notes
 * but the backend order had `receipt_kreatohub_...` or KreatoHub notes).
 *
 * @param {string|null|undefined} orderId - Razorpay order ID.
 * @returns {Promise<boolean>} True if the fetched order belongs to KreatoHub.
 */
export async function isKreatoHubOrderById(orderId) {
  if (!orderId || !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    return false;
  }

  try {
    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
    const order = await instance.orders.fetch(orderId);
    return isKreatoHubEntity(order);
  } catch (err) {
    console.warn(`⚠️ Unable to fetch Razorpay order ${orderId} for app check:`, err?.message || err);
    return false;
  }
}
