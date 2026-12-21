import request from 'supertest';
import Express from 'express';
import {useContainer, useExpressServer} from 'routing-controllers';
import {authModuleOptions} from '#auth/index.js';
import {coursesModuleOptions} from '#courses/index.js';
import {usersModuleOptions} from '../index.js';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {setContainer} from '#root/bootstrap/loadModules.js';
import {Container} from 'inversify';
import {sharedContainerModule} from '#root/container.js';
import {authContainerModule} from '#auth/container.js';
import {coursesContainerModule} from '#courses/container.js';
import {usersContainerModule} from '../container.js';
import {quizzesContainerModule} from '#root/modules/quizzes/container.js';
import {notificationsContainerModule} from '#root/modules/notifications/container.js';
import {anomaliesContainerModule} from '#root/modules/anomalies/container.js';
import {settingContainerModule} from '#root/modules/setting/container.js';
import {courseRegistrationContainerModule} from '#root/modules/courseRegistration/container.js';
import {projectsContainerModule} from '#root/modules/projects/container.js';
import {reportsContainerModule} from '#root/modules/reports/container.js';
import {hpSystemContainerModule} from '#root/modules/hpSystem/container.js';
import {ejectionPolicyContainerModule} from '#root/modules/ejectionPolicy/container.js';
import {emotionsContainerModule} from '#root/modules/emotions/container.js';
import {genAIContainerModule} from '#root/modules/genAI/container.js';
import {studentQuestionsContainerModule} from '#root/modules/studentQuestions/container.js';
import {announcementsContainerModule} from '#root/modules/announcements/container.js';
import {auditTrailsContainerModule} from '#root/modules/auditTrails/container.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {USERS_TYPES} from '../types.js';
import {UserRepository} from '#shared/database/providers/mongo/repositories/UserRepository.js';
import {ProgressRepository} from '#shared/database/providers/mongo/repositories/ProgressRepository.js';
import {ProgressService} from '../services/ProgressService.js';
import {IWatchTime, ItemType} from '#shared/interfaces/models.js';
import {ISubmission} from '#quizzes/interfaces/grading.js';
import {Collection, ObjectId} from 'mongodb';
import {faker} from '@faker-js/faker';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {describe, it, expect, beforeAll, vi} from 'vitest';
import {createEnrollment} from './utils/createEnrollment.js';

/**
 * Reported by SASTRA's production deployment: 59 students with an open
 * watchTime row on a QUIZ item who already have a genuine corresponding
 * record in quiz_submission_results. The orphan-recovery sweep refuses to
 * close QUIZ/PROJECT rows at all -- correctly, since it must never fabricate
 * a submission -- but it never checked whether one already existed. These
 * students were stuck on an item they had actually completed, blocked by
 * linear progression.
 *
 * Covers the fix: a QUIZ orphan is recoverable when, and only when, a real
 * submission already exists for that exact session (submittedAt at or
 * after the orphan's own startTime, so an unrelated earlier attempt isn't
 * mistaken for this one).
 */
describe(
  'ProgressService.recoverOrphanedWatchTimes — QUIZ submission recovery',
  {timeout: 90000},
  () => {
    const appInstance = Express();
    let app;
    let userRepo: UserRepository;
    let progressService: ProgressService;
    let progressRepo: ProgressRepository;
    let watchTimeCollection: Collection<IWatchTime>;
    let submissionCollection: Collection<ISubmission>;
    const testTokenUserId = faker.database.mongodbObjectId();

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
        settingContainerModule,
        courseRegistrationContainerModule,
        projectsContainerModule,
        reportsContainerModule,
        hpSystemContainerModule,
        ejectionPolicyContainerModule,
        emotionsContainerModule,
        genAIContainerModule,
        studentQuestionsContainerModule,
        announcementsContainerModule,
        auditTrailsContainerModule,
      );
      const inversifyAdapter = new InversifyAdapter(container);
      useContainer(inversifyAdapter);
      setContainer(container);
      const db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
      await db.connect();

      userRepo = container.get<UserRepository>(GLOBAL_TYPES.UserRepo);
      progressService = container.get<ProgressService>(
        USERS_TYPES.ProgressService,
      );
      progressRepo = container.get<ProgressRepository>(
        USERS_TYPES.ProgressRepo,
      );
      watchTimeCollection = await db.getCollection<IWatchTime>('watchTime');
      submissionCollection = await db.getCollection<ISubmission>(
        'quiz_submission_results',
      );

      app = useExpressServer(appInstance, {
        controllers: [
          ...(usersModuleOptions.controllers as Function[]),
          ...(authModuleOptions.controllers as Function[]),
          ...(coursesModuleOptions.controllers as Function[]),
        ],
        authorizationChecker: async () => true,
        defaultErrorHandler: true,
        validation: true,
      });
    });

    async function setupAuthMocks(studentUserId: string) {
      vi.spyOn(
        FirebaseAuthService.prototype,
        'getUserIdFromReq',
      ).mockImplementation(async () => studentUserId);
      vi.spyOn(
        FirebaseAuthService.prototype,
        'getCurrentUserFromToken',
      ).mockImplementation(async (token: string): Promise<any> => {
        if (token === 'test-token') {
          return {_id: testTokenUserId, roles: 'admin'};
        }
        return {_id: studentUserId, roles: 'user'};
      });
    }

    /**
     * Builds a 1-module/1-section/1-QUIZ-item course, enrolls a fresh student
     * with currentItem pointed at it, and inserts a genuinely orphaned
     * watchTime row for that quiz: started an hour ago, never stopped.
     */
    async function setupQuizOrphan() {
      const studentUserId = await userRepo.create({
        firebaseUID: faker.string.uuid(),
        email: faker.internet.email(),
        firstName: faker.person.firstName(),
        lastName: faker.person.lastName(),
        roles: 'user',
      });
      await setupAuthMocks(studentUserId);

      const courseRes = await request(app)
        .post('/courses')
        .send({
          name: faker.commerce.productName(),
          description: faker.commerce.productDescription(),
          versionName: 'Version 1',
          versionDescription: 'Initial version',
        })
        .set('Authorization', 'Bearer test-token')
        .expect(201);
      const courseId = courseRes.body._id;
      // Reuse the version POST /courses already created (and seeded course
      // settings for), rather than POSTing a second one via
      // /courses/:id/versions -- that path doesn't create a settings doc,
      // which makes any later call that reads course settings 500.
      const versionId = courseRes.body.versions[0];

      const moduleRes = await request(app)
        .post(`/courses/versions/${versionId}/modules`)
        .send({name: faker.commerce.productName(), description: 'module'})
        .set('Authorization', 'Bearer test-token')
        .expect(201);
      const moduleId = moduleRes.body.version.modules[0].moduleId;

      const sectionRes = await request(app)
        .post(`/courses/versions/${versionId}/modules/${moduleId}/sections`)
        .send({name: faker.commerce.productName(), description: 'section'})
        .set('Authorization', 'Bearer test-token')
        .expect(201);
      const sectionId =
        sectionRes.body.version.modules[0].sections[0].sectionId;

      const itemRes = await request(app)
        .post(
          `/courses/versions/${versionId}/modules/${moduleId}/sections/${sectionId}/items`,
        )
        .send({
          name: faker.commerce.productName(),
          description: faker.commerce.productDescription(),
          type: ItemType.QUIZ,
          quizDetails: {
            questionVisibility: 3,
            allowPartialGrading: true,
            allowSkip: true,
            allowHint: true,
            maxAttempts: 5,
            releaseTime: faker.date.past(),
            quizType: 'NO_DEADLINE',
            showCorrectAnswersAfterSubmission: true,
            showExplanationAfterSubmission: true,
            showScoreAfterSubmission: true,
            approximateTimeToComplete: '00:30:00',
            passThreshold: 0.7,
          },
        })
        .set('Authorization', 'Bearer test-token')
        .expect(201);
      const itemId = itemRes.body.itemsGroup.items[0]._id;

      await createEnrollment(
        app,
        studentUserId,
        courseId,
        versionId,
        moduleId,
        sectionId,
        itemId,
      );

      const startTime = new Date(Date.now() - 60 * 60 * 1000);
      const watchTimeDoc: IWatchTime = {
        userId: new ObjectId(studentUserId),
        courseId: new ObjectId(courseId),
        courseVersionId: new ObjectId(versionId),
        itemId: new ObjectId(itemId),
        startTime,
      } as IWatchTime;
      const insertResult = await watchTimeCollection.insertOne(watchTimeDoc);

      return {
        studentUserId,
        courseId,
        versionId,
        itemId,
        startTime,
        watchTimeId: insertResult.insertedId,
      };
    }

    it('QUIZ: closes an orphaned session and advances progress when a genuine submission exists', async () => {
      const {
        studentUserId,
        courseId,
        versionId,
        itemId,
        startTime,
        watchTimeId,
      } = await setupQuizOrphan();

      // A real submission that happened during this exact session.
      await submissionCollection.insertOne({
        quizId: new ObjectId(itemId),
        userId: new ObjectId(studentUserId),
        attemptId: new ObjectId(),
        submittedAt: new Date(startTime.getTime() + 5 * 60 * 1000),
        gradingResult: {gradingStatus: 'PASSED'},
      } as unknown as ISubmission);

      const result = await progressService.recoverOrphanedWatchTimes(0, 500);
      expect(result.scanned).toBeGreaterThanOrEqual(1);

      const record = await watchTimeCollection.findOne({_id: watchTimeId});
      expect(record?.endTime).toBeDefined();

      const progress = await progressRepo.findProgress(
        studentUserId,
        courseId,
        versionId,
      );
      // Single-item course: closing the only item completes it.
      expect(progress?.completed).toBe(true);
    });

    it('QUIZ: leaves an orphaned session untouched when no submission exists', async () => {
      const {studentUserId, courseId, versionId, watchTimeId} =
        await setupQuizOrphan();

      const result = await progressService.recoverOrphanedWatchTimes(0, 500);
      expect(result.scanned).toBeGreaterThanOrEqual(1);

      // No submission at all -- must never be fabricated. Row stays open,
      // exactly like before this fix.
      const record = await watchTimeCollection.findOne({_id: watchTimeId});
      expect(record?.endTime).toBeUndefined();

      const progress = await progressRepo.findProgress(
        studentUserId,
        courseId,
        versionId,
      );
      expect(progress?.completed).toBe(false);
    });

    it('QUIZ: ignores a submission from before the orphaned session started', async () => {
      const {
        studentUserId,
        courseId,
        versionId,
        itemId,
        startTime,
        watchTimeId,
      } = await setupQuizOrphan();

      // A genuine submission exists, but it predates this orphaned session --
      // an earlier attempt, not evidence for this one. Must not be used to
      // close this row.
      await submissionCollection.insertOne({
        quizId: new ObjectId(itemId),
        userId: new ObjectId(studentUserId),
        attemptId: new ObjectId(),
        submittedAt: new Date(startTime.getTime() - 60 * 60 * 1000),
        gradingResult: {gradingStatus: 'FAILED'},
      } as unknown as ISubmission);

      const result = await progressService.recoverOrphanedWatchTimes(0, 500);
      expect(result.scanned).toBeGreaterThanOrEqual(1);

      const record = await watchTimeCollection.findOne({_id: watchTimeId});
      expect(record?.endTime).toBeUndefined();

      const progress = await progressRepo.findProgress(
        studentUserId,
        courseId,
        versionId,
      );
      expect(progress?.completed).toBe(false);
    });
  },
);
