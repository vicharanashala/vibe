import {NextFunction, Request, RequestHandler, Response} from 'express';
import {injectable} from 'inversify';
import {
  ExpressMiddlewareInterface,
  Middleware,
  getFromContainer,
} from 'routing-controllers';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {createRateLimiter} from './rateLimiter.js';

/** Requests allowed per minute. */
export const RATE_LIMITS = {
  /** Everything one signed-in person does. */
  user: 300,
  /** Everything signed-out visitors do from one address, often a whole campus. */
  address: 600,
  /** Lessons one person starts or stops. */
  lesson: 60,
  /** Quizzes one person submits. */
  quizSubmit: 20,
  /** Password signups and logins from one address. */
  login: 100,
};

/** Routes with their own, lower limit, on top of the general one. */
const LIMITED_ROUTES: [RegExp, number][] = [
  [
    /\/progress\/courses\/[^/]+\/versions\/[^/]+\/(start|stop)\/?$/i,
    RATE_LIMITS.lesson,
  ],
  [/\/quizzes\/[^/]+\/attempt\/[^/]+\/submit\/?$/i, RATE_LIMITS.quizSubmit],
  [/\/auth\/(signup|login)\/?$/i, RATE_LIMITS.login],
];

/**
 * Limits how many requests one person can send. People who are signed in are
 * counted by account, so a classroom sharing one address is not counted as one
 * person; only signed-out requests are counted by address.
 *
 * Runs as a routing-controllers middleware because those come after CORS: a
 * browser can only read a refusal that carries the CORS headers. Counts are
 * kept in memory, so each server instance counts on its own.
 */
@Middleware({type: 'before'})
@injectable()
export class RateLimitMiddleware implements ExpressMiddlewareInterface {
  private readonly userLimiter = this.perMinute(RATE_LIMITS.user);
  private readonly addressLimiter = this.perMinute(RATE_LIMITS.address);
  private readonly routeLimiters = LIMITED_ROUTES.map(
    ([path, max]) => [path, this.perMinute(max)] as const,
  );

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const token = req.headers.authorization?.split(' ')[1];
    // Only a verified token counts: a made-up one must not get its own
    // allowance, or use up someone else's.
    const uid = token
      ? await getFromContainer(FirebaseAuthService).getVerifiedUid(token)
      : null;
    res.locals.rateLimitKey = uid ? `user:${uid}` : `address:${req.ip}`;

    const general = uid ? this.userLimiter : this.addressLimiter;
    const route =
      req.method === 'POST' &&
      this.routeLimiters.find(([path]) => path.test(req.path))?.[1];
    general(req, res, error =>
      error || !route ? next(error) : route(req, res, next),
    );
  }

  private perMinute(max: number): RequestHandler {
    return createRateLimiter({
      windowMs: 60 * 1000,
      max,
      keyGenerator: (_req, res) => res.locals.rateLimitKey,
      message: {
        status: 429,
        message: 'Too many requests. Please wait a minute and try again.',
      },
    });
  }
}
