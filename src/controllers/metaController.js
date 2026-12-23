import { sendMetaCapiEvent } from '../services/metaCapiService.js';

/**
 * @desc    Generic Meta Conversions API (CAPI) event relay
 * @route   POST /api/meta/events
 * @access  Public (optionally enriched with req.user when authenticated)
 */
export const trackMetaEvent = async (req, res, next) => {
  try {
    const body = req.body || {};
    const eventName = body.event_name || body.eventName;

    if (!eventName || typeof eventName !== 'string' || !eventName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'event_name is required',
      });
    }

    const eventId = body.event_id || body.eventId;
    const eventTime = body.event_time || body.eventTime;
    const eventSourceUrl = body.event_source_url || body.eventSourceUrl;
    const actionSource = body.action_source || body.actionSource || 'website';
    const customData = body.custom_data || body.customData || {};
    const rawUserData = body.user_data || body.userData || {};

    const mergedUserData = {
      ...rawUserData,
      email: rawUserData.email || rawUserData.em || body.email || req.user?.email,
      phone: rawUserData.phone || rawUserData.phoneNumber || rawUserData.ph || body.phone || body.phoneNumber || req.user?.phoneNumber,
      fullName: rawUserData.fullName || rawUserData.name || body.name || req.user?.name,
      externalId: rawUserData.externalId || rawUserData.external_id || req.user?._id?.toString(),
      fbp: rawUserData.fbp || rawUserData._fbp || body.fbp || body._fbp,
      fbc: rawUserData.fbc || rawUserData._fbc || body.fbc || body._fbc,
    };

    const result = await sendMetaCapiEvent({
      eventName: eventName.trim(),
      eventId,
      eventTime,
      eventSourceUrl,
      actionSource,
      userData: mergedUserData,
      customData,
      req,
    });

    return res.status(200).json({
      success: result.success,
      skipped: Boolean(result.skipped),
      event_id: result.event_id || eventId || null,
      metaResponse: result.metaResponse || null,
      ...(result.reason ? { reason: result.reason } : {}),
      ...(result.error ? { error: result.error } : {}),
    });
  } catch (error) {
    next(error);
  }
};
