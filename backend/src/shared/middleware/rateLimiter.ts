import rateLimit, {Options, RateLimitRequestHandler} from 'express-rate-limit';

interface LimiterOptions {
  windowMs?: number; // Time window in milliseconds, 1 minute by default
  max?: number; // Max requests per window per key, 300 by default
  message?: object | string;
  /** Who a request counts against; the client IP when not given. */
  keyGenerator?: Options['keyGenerator'];
}

/**
 * Returns a configured rate limiter middleware
 * @param options Limiter options
 */
export const createRateLimiter = (options?: LimiterOptions): RateLimitRequestHandler => {
  return rateLimit({
    windowMs: options?.windowMs ?? 60 * 1000,
    max: options?.max ?? 300,
    standardHeaders: true,                          // Send RateLimit-* headers
    legacyHeaders: false,                           // Disable X-RateLimit-* headers
    message: options?.message ?? {
      status: 429,
      error: 'Too many requests, please try again later.',
    },
    ...(options?.keyGenerator ? {keyGenerator: options.keyGenerator} : {}),
  });
};
