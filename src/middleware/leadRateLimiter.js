// In-memory sliding window rate limiter for public form submissions (Leads, Partners, etc.)
// Prevents spam submissions without needing external dependencies

const DEFAULT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_MAX_REQUESTS = 5;

export const createIpRateLimiter = ({
  windowMs = DEFAULT_WINDOW_MS,
  maxRequests = DEFAULT_MAX_REQUESTS
} = {}) => {
  const requestMap = new Map();

  // Periodically clean up expired entries every 15 minutes
  setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of requestMap.entries()) {
      if (now - data.firstRequestTime > windowMs) {
        requestMap.delete(ip);
      }
    }
  }, 15 * 60 * 1000).unref(); // unref so it won't keep process alive on exit

  return (req, res, next) => {
    try {
      const clientIp =
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.ip ||
        req.socket?.remoteAddress ||
        'unknown-ip';

      const now = Date.now();
      const entry = requestMap.get(clientIp);

      if (!entry || now - entry.firstRequestTime > windowMs) {
        requestMap.set(clientIp, {
          count: 1,
          firstRequestTime: now
        });
        return next();
      }

      entry.count += 1;

      if (entry.count > maxRequests) {
        const remainingSeconds = Math.ceil((windowMs - (now - entry.firstRequestTime)) / 1000);
        return res.status(429).json({
          success: false,
          message: `Too many submissions from this IP. Please try again after ${Math.ceil(remainingSeconds / 60)} minute(s).`,
          retryAfterSeconds: remainingSeconds
        });
      }

      next();
    } catch (error) {
      console.error('Rate limiter error:', error);
      next(); // Fail open so valid users aren't blocked on unexpected error
    }
  };
};

export const leadRateLimiter = createIpRateLimiter();
export const partnerRateLimiter = createIpRateLimiter();
