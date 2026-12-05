import request from 'supertest';
import Express from 'express';
import {useContainer, useExpressServer} from 'routing-controllers';
import {Container} from 'inversify';
import {describe, it, expect, beforeAll} from 'vitest';

import {sharedContainerModule} from '#root/container.js';
import {authContainerModule} from '#auth/container.js';
import {usersContainerModule} from '#root/modules/users/container.js';
import {coursesContainerModule} from '#root/modules/courses/container.js';
import {quizzesContainerModule} from '#root/modules/quizzes/container.js';
import {notificationsContainerModule} from '#root/modules/notifications/container.js';
import {anomaliesContainerModule} from '#root/modules/anomalies/container.js';
import {projectsContainerModule} from '#root/modules/projects/container.js';
import {hpSystemContainerModule} from '#root/modules/hpSystem/container.js';
import {courseRegistrationContainerModule} from '#root/modules/courseRegistration/container.js';
import {reportsContainerModule} from '#root/modules/reports/container.js';
import {ejectionPolicyContainerModule} from '#root/modules/ejectionPolicy/container.js';
import {emotionsContainerModule} from '#root/modules/emotions/container.js';
import {genAIContainerModule} from '#root/modules/genAI/container.js';
import {studentQuestionsContainerModule} from '#root/modules/studentQuestions/container.js';
import {announcementsContainerModule} from '#root/modules/announcements/container.js';
import {auditTrailsContainerModule} from '#root/modules/auditTrails/container.js';
import {settingContainerModule} from '#root/modules/setting/container.js';

import {InversifyAdapter} from '#root/inversify-adapter.js';
import {setContainer} from '#root/bootstrap/loadModules.js';
import {authModuleOptions} from '#auth/index.js';
import {AUTH_TYPES} from '#auth/types.js';
import {FirebaseAuthService} from '#auth/services/FirebaseAuthService.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {UserRepository} from '#shared/database/providers/mongo/repositories/UserRepository.js';

/**
 * Google's OAuth profile doesn't always carry a given/family name (Workspace
 * accounts, or any account that only set a display name) -- AuthPage.tsx
 * sends `firstName: result._tokenResponse.firstName || ""` in that case, and
 * FirebaseAuthService.getCurrentUserFromToken's own fallback provisioning
 * path does the same thing via `displayName?.split(' ')[0] || ''`. Either
 * way the request carries an empty string, not a missing field.
 *
 * GoogleSignUpBody.firstName used to be `@Matches(/^[A-Za-z ]+$/)` with no
 * `@IsOptional()` -- the `+` rejects an empty string, so routing-controllers'
 * validation middleware 400'd the request before deriveUserNames() (which
 * exists specifically to backfill a blank name) ever ran. Drives the real
 * HTTP layer so the actual validation decorators are exercised, not just the
 * service method directly.
 */
describe('POST /auth/signup/google — blank given/family name from Google (D-11)', {timeout: 60000}, () => {
  let app;
  let authService: FirebaseAuthService;
  let userRepo: UserRepository;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';

    const container = new Container();
    await container.load(
      sharedContainerModule,
      authContainerModule,
      usersContainerModule,
      coursesContainerModule,
      quizzesContainerModule,
      notificationsContainerModule,
      anomaliesContainerModule,
      projectsContainerModule,
      hpSystemContainerModule,
      courseRegistrationContainerModule,
      reportsContainerModule,
      ejectionPolicyContainerModule,
      emotionsContainerModule,
      genAIContainerModule,
      studentQuestionsContainerModule,
      announcementsContainerModule,
      auditTrailsContainerModule,
      settingContainerModule,
    );
    const inversifyAdapter = new InversifyAdapter(container);
    useContainer(inversifyAdapter);
    setContainer(container);
    const db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
    await db.connect();

    authService = container.get<FirebaseAuthService>(AUTH_TYPES.AuthService);
    userRepo = container.get<UserRepository>(GLOBAL_TYPES.UserRepo);

    const appInstance = Express();
    app = useExpressServer(appInstance, {
      controllers: [...(authModuleOptions.controllers as Function[])],
      defaultErrorHandler: true,
      validation: true,
    });
  });

  it('accepts an empty firstName from Google and derives a usable one instead of 400ing', async () => {
    const fixedUid = 'blank-name-uid-' + Date.now();
    const fixedEmail = `jane.doe.blank-${Date.now()}@example.com`;

    (authService as any).auth = {
      verifyIdToken: async () => ({uid: fixedUid, email: fixedEmail}),
    };

    // Full shape of the real bug report: a student who actually uploaded/
    // captured a face photo, not just a bare name-only signup -- matches
    // what completeGoogleSignup/finishGoogleSignup (AuthPage.tsx) actually
    // sends once the photo step completes.
    const fakeEmbedding = Array.from({length: 1024}, (_, i) => i / 1024);
    const res = await request(app)
      .post('/auth/signup/google')
      .set('Authorization', 'Bearer fake-token')
      .send({
        email: fixedEmail,
        firstName: '',
        lastName: '',
        role: 'student',
        profileImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD=',
        faceEmbeddingHuman: fakeEmbedding,
      });

    expect(res.status).toBe(201);

    const user = await userRepo.findByFirebaseUID(fixedUid);
    expect(user).not.toBeNull();
    expect(user!.profileImage).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD=');
    expect(user!.faceEmbeddingHuman).toHaveLength(1024);
    // deriveUserNames falls back to the sanitized email local-part when the
    // given name is blank -- never a literal empty string, which would have
    // failed the firstName regex on every later profile save too.
    expect(user!.firstName.length).toBeGreaterThan(0);
    expect(user!.firstName).toBe('jane doe blank');
  });

  it('still rejects a firstName containing non-alphabetic characters', async () => {
    const fixedUid = 'bad-name-uid-' + Date.now();
    const fixedEmail = `bad-name-${Date.now()}@example.com`;

    (authService as any).auth = {
      verifyIdToken: async () => ({uid: fixedUid, email: fixedEmail}),
    };

    const res = await request(app)
      .post('/auth/signup/google')
      .set('Authorization', 'Bearer fake-token')
      .send({
        email: fixedEmail,
        firstName: 'John123',
        role: 'student',
      });

    expect(res.status).toBe(400);
  });
});
