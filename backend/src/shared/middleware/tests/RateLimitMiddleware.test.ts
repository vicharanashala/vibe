import 'reflect-metadata';
import {once} from 'events';
import {Server} from 'http';
import {AddressInfo} from 'net';
import Express from 'express';
import {Container, injectable} from 'inversify';
import {
  Get,
  JsonController,
  Post,
  useContainer,
  useExpressServer,
} from 'routing-controllers';
import request from 'supertest';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {RATE_LIMITS, RateLimitMiddleware} from '../RateLimitMiddleware.js';

const ORIGIN = 'https://vibe.example';
const LESSON = '/users/progress/courses/c1/versions/v1';
const SUBMIT = '/quizzes/q1/attempt/a1/submit';

@injectable()
@JsonController()
class StubController {
  @Get('/lessons')
  lessons() {
    return {ok: true};
  }

  @Post('/users/progress/courses/:courseId/versions/:versionId/start')
  start() {
    return {ok: true};
  }

  @Post('/users/progress/courses/:courseId/versions/:versionId/stop')
  stop() {
    return {ok: true};
  }

  @Post('/quizzes/:quizId/attempt/:attemptId/submit')
  submit() {
    return {ok: true};
  }

  @Post('/auth/signup')
  signup() {
    return {ok: true};
  }
}

/** Set up as in index.ts, with a stand-in for Firebase. */
describe('RateLimitMiddleware', {timeout: 30000}, () => {
  // One server and address per test: given an app, supertest opens a new port
  // for every request, and some of those belong to other programs.
  let server: Server;
  let url: string;

  beforeEach(async () => {
    const container = new Container();
    container.bind(StubController).toSelf();
    container.bind(RateLimitMiddleware).toSelf().inSingletonScope();
    container.bind(FirebaseAuthService).toConstantValue({
      // "valid-<uid>" or "valid-<uid>.<n>" for a refreshed token.
      getVerifiedUid: async (token: string) =>
        token.match(/^valid-([^.]+)/)?.[1] ?? null,
    } as unknown as FirebaseAuthService);
    useContainer(new InversifyAdapter(container));

    const app = Express();
    app.set('trust proxy', 1);
    useExpressServer(app, {
      controllers: [StubController],
      middlewares: [RateLimitMiddleware],
      routePrefix: '/api',
      cors: {origin: [ORIGIN], credentials: true},
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    server.close();
  });

  interface Caller {
    token?: string;
    address?: string;
  }

  function send(
    method: 'get' | 'post' | 'options',
    path: string,
    {token, address = '203.0.113.1'}: Caller = {},
  ) {
    const req = request(url)
      [method](`/api${path}`)
      .set('Origin', ORIGIN)
      .set('X-Forwarded-For', address);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  }

  /** Sends the same request many times; returns how many were refused. */
  async function refused(
    count: number,
    method: 'get' | 'post' | 'options',
    path: string,
    caller?: (i: number) => Caller,
  ) {
    let total = 0;
    for (let start = 0; start < count; start += 50) {
      const batch = Array.from({length: Math.min(50, count - start)}, (_, i) =>
        send(method, path, caller?.(start + i)),
      );
      for (const {status} of await Promise.all(batch)) {
        expect([200, 204, 429]).toContain(status);
        if (status === 429) total++;
      }
    }
    return total;
  }

  it('refuses a burst from one person', async () => {
    const me = () => ({token: 'valid-me'});
    expect(await refused(RATE_LIMITS.user, 'get', '/lessons', me)).toBe(0);
    expect(await refused(5, 'get', '/lessons', me)).toBe(5);
  });

  it('does not block a classroom behind one address', async () => {
    // 100 students, 8 requests each: over the limit for one address.
    const student = (i: number) => ({token: `valid-student${i % 100}`});
    expect(await refused(800, 'get', '/lessons', student)).toBe(0);
  });

  it('counts a person across addresses and refreshed tokens', async () => {
    const moving = (i: number) => ({
      token: `valid-me.${i}`,
      address: `203.0.113.${i % 250}`,
    });
    expect(await refused(RATE_LIMITS.user + 5, 'get', '/lessons', moving)).toBe(
      5,
    );
  });

  it('counts made-up tokens by address', async () => {
    const forged = (i: number) => ({token: `forged-${i}`});
    expect(
      await refused(RATE_LIMITS.address + 5, 'get', '/lessons', forged),
    ).toBe(5);
    // Nobody else is affected.
    expect((await send('get', '/lessons', {token: 'valid-me'})).status).toBe(
      200,
    );
    expect(
      (await send('get', '/lessons', {address: '198.51.100.7'})).status,
    ).toBe(200);
  });

  it('ignores an address the caller adds in front', async () => {
    const spoofed = (i: number) => ({
      address: `198.51.100.${i % 250}, 203.0.113.1`,
    });
    expect(
      await refused(RATE_LIMITS.address + 5, 'get', '/lessons', spoofed),
    ).toBe(5);
  });

  it('has lower limits for quiz submissions, lessons and signups', async () => {
    const me = () => ({token: 'valid-me'});
    expect(await refused(RATE_LIMITS.quizSubmit + 3, 'post', SUBMIT, me)).toBe(
      3,
    );
    // A different spelling of the same address counts too.
    expect(await refused(2, 'post', `${SUBMIT.toUpperCase()}/`, me)).toBe(2);
    // Starting and stopping share one limit, separate from quizzes.
    const half = RATE_LIMITS.lesson / 2;
    expect(await refused(half, 'post', `${LESSON}/start`, me)).toBe(0);
    expect(await refused(half + 3, 'post', `${LESSON}/stop`, me)).toBe(3);
    expect((await send('get', '/lessons', me())).status).toBe(200);

    expect(await refused(RATE_LIMITS.login + 3, 'post', '/auth/signup')).toBe(
      3,
    );
  });

  it('tells the browser why, and when to try again', async () => {
    const me = {token: 'valid-me'};
    await refused(RATE_LIMITS.quizSubmit, 'post', SUBMIT, () => me);
    const res = await send('post', SUBMIT, me);
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/too many requests/i);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  });

  it('does not count CORS preflight requests', async () => {
    expect(await refused(RATE_LIMITS.address + 5, 'options', '/lessons')).toBe(
      0,
    );
    expect((await send('get', '/lessons')).status).toBe(200);
  });
});
