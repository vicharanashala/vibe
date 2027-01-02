import 'reflect-metadata';
import {
  coursesContainerModules,
  coursesModuleOptions,
} from '#root/modules/courses/index.js';
import {
  useExpressServer,
  useContainer,
  RoutingControllersOptions,
} from 'routing-controllers';
import {anomaliesContainerModule} from '#root/modules/anomalies/container.js';
import {settingContainerModule} from '#root/modules/setting/container.js';
import {courseRegistrationContainerModule} from '#root/modules/courseRegistration/container.js';
import {projectsContainerModule} from '#root/modules/projects/container.js';
import {reportsContainerModule} from '#root/modules/reports/container.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {hpSystemContainerModule} from '#root/modules/hpSystem/container.js';
import {ejectionPolicyContainerModule} from '#root/modules/ejectionPolicy/container.js';
import {emotionsContainerModule} from '#root/modules/emotions/container.js';
import {genAIContainerModule} from '#root/modules/genAI/container.js';
import {studentQuestionsContainerModule} from '#root/modules/studentQuestions/container.js';
import {announcementsContainerModule} from '#root/modules/announcements/container.js';
import {auditTrailsContainerModule} from '#root/modules/auditTrails/container.js';
import Express from 'express';
import {ObjectId} from 'mongodb';
import request from 'supertest';
import {faker} from '@faker-js/faker';
import {describe, it, expect, beforeAll, beforeEach, vi} from 'vitest';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {Container} from 'inversify';
import {CourseController} from '#root/modules/courses/controllers/CourseController.js';
import {CourseVersionController} from '#root/modules/courses/controllers/CourseVersionController.js';
import {ItemController} from '#root/modules/courses/controllers/ItemController.js';
import {ModuleController} from '#root/modules/courses/controllers/ModuleController.js';
import {SectionController} from '#root/modules/courses/controllers/SectionController.js';
import {EnrollmentController} from '#root/modules/users/controllers/EnrollmentController.js';
import {ProgressController} from '#root/modules/users/controllers/ProgressController.js';
import {AttemptController} from '#root/modules/quizzes/controllers/AttemptController.js';
import {ProjectController} from '#root/modules/projects/controllers/projectController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {currentUserChecker} from '#root/shared/functions/currentUserChecker.js';
import {UserRepository} from '#root/shared/database/providers/mongo/repositories/UserRepository.js';
import {ItemType} from '#root/shared/interfaces/models.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {ProgressRepository} from '#root/shared/database/providers/mongo/repositories/ProgressRepository.js';

// ProgressService reads the course settings through the app-wide container.
const app_ = vi.hoisted(() => ({container: null as any}));
vi.mock('#root/bootstrap/loadModules.js', async importOriginal => ({
  ...(await importOriginal<object>()),
  getContainer: () => app_.container,
}));

/**
 * Skipping a lesson through the real endpoint: optional items and quizzes that
 * cannot be taken may be skipped, everything else is refused. Same harness as
 * courses/tests/ContentLocking.test.ts.
 */
describe('Skipping a lesson', () => {
  const App = Express();
  let app: any;
  let db: MongoDatabase;
  let courseId: string;
  let versionId: string;
  let moduleId: string;
  let sectionId: string;
  let userRepo: UserRepository;
  let progressRepo: ProgressRepository;
  let registerTestUser: (token: string, id: string, roles: string) => void;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const container = new Container();
    await container.load(
      ...coursesContainerModules,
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
    app_.container = container;
    useContainer(new InversifyAdapter(container));
    db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
    await db.connect();
    userRepo = container.get<UserRepository>(GLOBAL_TYPES.UserRepo);
    progressRepo = container.get<ProgressRepository>(USERS_TYPES.ProgressRepo);

    const tokenToUser = new Map<string, {_id: string; roles: string}>();
    vi.spyOn(
      FirebaseAuthService.prototype,
      'getCurrentUserFromToken',
    ).mockImplementation(async (token: string) => {
      const user = tokenToUser.get(token);
      if (!user) throw new Error(`No mocked identity for token "${token}"`);
      return user as any;
    });
    registerTestUser = (token, id, roles) =>
      tokenToUser.set(token, {_id: id, roles});

    const options: RoutingControllersOptions = {
      controllers: [
        CourseController,
        CourseVersionController,
        ModuleController,
        SectionController,
        ItemController,
        EnrollmentController,
        ProgressController,
        AttemptController,
        ProjectController,
        CourseSettingController,
      ],
      middlewares: coursesModuleOptions.middlewares,
      defaultErrorHandler: coursesModuleOptions.defaultErrorHandler,
      authorizationChecker: async action =>
        !!action.request.headers['authorization']?.split(' ')[1],
      currentUserChecker,
      validation: coursesModuleOptions.validation,
    };
    app = useExpressServer(App, options);

    const adminId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Instructor',
      lastName: 'Account',
      roles: 'user',
    });
    registerTestUser('test-token', adminId, 'admin');

    // The first writes create collections and indexes, which can hit MongoDB's
    // short lock timeout. Wait until a course can be created.
    await vi.waitFor(
      () =>
        request(app)
          .post('/courses')
          .set('Authorization', 'Bearer test-token')
          .send({
            name: 'Warm-up course',
            description: 'Created before the tests start',
            versionName: 'Version one',
            versionDescription: 'First version',
          })
          .expect(201),
      {timeout: 30000, interval: 250},
    );
  }, 90000);

  const admin = (r: request.Test) =>
    r.set('Authorization', 'Bearer test-token');
  const ok = (status: number) => (res: request.Response) => {
    if (res.status !== status) {
      throw new Error(
        `${(res as any).req.method} ${(res as any).req.path}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`,
      );
    }
  };
  const as = (token: string, r: request.Test) =>
    r.set('Authorization', `Bearer ${token}`);

  async function addModule(): Promise<string> {
    const mod = await admin(
      request(app).post(`/courses/versions/${versionId}/modules`),
    )
      .send({name: faker.commerce.productName(), description: 'A module'})
      .expect(ok(201));
    return mod.body.version.modules.at(-1).moduleId.toString();
  }

  async function addSection(m = moduleId): Promise<string> {
    const res = await admin(
      request(app).post(`/courses/versions/${versionId}/modules/${m}/sections`),
    )
      .send({name: faker.commerce.productName(), description: 'A section'})
      .expect(ok(201));
    return res.body.version.modules
      .find((x: any) => x.moduleId === m)
      .sections.at(-1)
      .sectionId.toString();
  }

  // Two seconds long: the stop endpoint's watch-time check passes at once.
  async function addVideo(section = sectionId, m = moduleId): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${m}/sections/${section}/items`,
      ),
    )
      .send({
        name: faker.commerce.productName(),
        description: 'A video',
        type: ItemType.VIDEO,
        videoDetails: {
          URL: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          startTime: '00:00:00',
          endTime: '00:00:02',
          points: 1,
        },
      })
      .expect(ok(201));
    return res.body.itemsGroup.items.at(-1)._id.toString();
  }

  async function addQuiz(section = sectionId): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${moduleId}/sections/${section}/items`,
      ),
    )
      .send({
        name: faker.commerce.productName(),
        description: 'A quiz',
        type: ItemType.QUIZ,
        quizDetails: {
          questionVisibility: 3,
          allowPartialGrading: true,
          allowSkip: false,
          deadline: faker.date.future(),
          allowHint: true,
          maxAttempts: 1,
          releaseTime: faker.date.past(),
          quizType: 'DEADLINE',
          showCorrectAnswersAfterSubmission: true,
          showExplanationAfterSubmission: true,
          showScoreAfterSubmission: true,
          approximateTimeToComplete: '00:30:00',
          passThreshold: 0,
        },
      })
      .expect(ok(201));
    return res.body.itemsGroup.items.at(-1)._id.toString();
  }

  async function enroll(role = 'STUDENT') {
    const studentId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Student',
      lastName: 'Account',
      roles: 'user',
    });
    const token = `user-token-${studentId}`;
    registerTestUser(token, studentId, 'user');
    await admin(
      request(app).post(
        `/users/${studentId}/enrollments/courses/${courseId}/versions/${versionId}`,
      ),
    )
      .send({role})
      .expect(200);
    return {token, studentId};
  }

  const startBody = (itemId: string, s = sectionId, m = moduleId) => ({
    itemId,
    moduleId: m,
    sectionId: s,
  });
  const start = (token: string, itemId: string, s = sectionId, m = moduleId) =>
    as(
      token,
      request(app).post(
        `/users/progress/courses/${courseId}/versions/${versionId}/start`,
      ),
    ).send(startBody(itemId, s, m));
  const stop = (
    token: string,
    itemId: string,
    watchItemId: string,
    s = sectionId,
    m = moduleId,
    extra: Record<string, unknown> = {},
  ) =>
    as(
      token,
      request(app).post(
        `/users/progress/courses/${courseId}/versions/${versionId}/stop`,
      ),
    ).send({watchItemId, ...startBody(itemId, s, m), ...extra});

  async function complete(token: string, itemId: string) {
    const started = await start(token, itemId).expect(ok(200));
    await stop(token, itemId, started.body.watchItemId).expect(ok(200));
  }

  const progressOf = async (studentId: string) => {
    const p = await progressRepo.findProgress(studentId, courseId, versionId);
    return {
      currentItem: p?.currentItem?.toString(),
      completed: p?.completed,
    };
  };

  const setLinear = async (linear: boolean) => {
    const settings = await db.getCollection<any>('courseSettings');
    await settings.updateOne(
      {courseVersionId: new ObjectId(versionId)},
      {$set: {'settings.linearProgressionEnabled': linear}},
    );
  };

  beforeEach(async () => {
    const course = await admin(request(app).post('/courses'))
      .send({
        name: faker.commerce.productName(),
        description: faker.commerce.productDescription(),
        versionName: 'Version one',
        versionDescription: 'First version',
      })
      .expect(ok(201));
    courseId = course.body._id.toString();
    versionId = course.body.versions[0].toString();
    moduleId = await addModule();
    sectionId = await addSection();
  });

  const skip = (token: string, itemId: string) =>
    as(token, request(app).post(`/users/items/${itemId}/skip`)).send({});

  const makeOptional = (itemId: string) =>
    admin(
      request(app).put(
        `/courses/versions/${versionId}/items/${itemId}/optional`,
      ),
    )
      .send({isOptional: true})
      .expect(ok(200));

  const isDone = (studentId: string, itemId: string) =>
    progressRepo.isItemCompleted(studentId, courseId, versionId, itemId);

  /** Links a question bank and records one attempt on the quiz. */
  async function recordAttempt(
    studentId: string,
    quizId: string,
    {
      questions,
      remainingAttempts,
    }: {questions: number; remainingAttempts: number},
  ) {
    const quizzes = await db.getCollection<any>('quizzes');
    await quizzes.updateOne(
      {_id: new ObjectId(quizId)},
      {
        $set: {
          'details.questionBankRefs': [{bankId: new ObjectId(), count: 1}],
        },
      },
    );
    const ids = {
      userId: new ObjectId(studentId),
      quizId: new ObjectId(quizId),
    };
    const attempts = await db.getCollection<any>('quiz_attempts');
    const {insertedId} = await attempts.insertOne({
      ...ids,
      questionDetails: Array.from({length: questions}, () => ({
        questionId: new ObjectId(),
      })),
    });
    const metrics = await db.getCollection<any>('user_quiz_metrics');
    await metrics.insertOne({
      ...ids,
      cohortId: null,
      latestAttemptId: insertedId,
      latestAttemptStatus: 'SUBMITTED',
      remainingAttempts,
      skipCount: 0,
      attempts: [{attemptId: insertedId}],
    });
  }

  async function expectRefused(
    student: {token: string; studentId: string},
    itemId: string,
    status: number,
  ) {
    const before = await progressOf(student.studentId);
    await skip(student.token, itemId).expect(ok(status));
    expect(await progressOf(student.studentId)).toEqual(before);
    expect(await isDone(student.studentId, itemId)).toBe(false);
  }

  it('refuses a required video', async () => {
    const video = await addVideo();
    await addVideo();
    await expectRefused(await enroll(), video, 400);
  });

  it('refuses a quiz that can still be taken', async () => {
    const quiz = await addQuiz();
    await addVideo();
    const student = await enroll();
    await recordAttempt(student.studentId, quiz, {
      questions: 1,
      remainingAttempts: 1,
    });
    await expectRefused(student, quiz, 400);
  });

  it('lets a teacher mark an item optional, and undo it', async () => {
    const video = await addVideo();
    const teacher = await enroll('INSTRUCTOR');
    const student = await enroll();
    const setOptional = (isOptional: boolean) =>
      as(
        teacher.token,
        request(app).put(
          `/courses/versions/${versionId}/items/${video}/optional`,
        ),
      ).send({isOptional});

    expect((await setOptional(true).expect(ok(200))).body.isOptional).toBe(
      true,
    );
    await setOptional(false).expect(ok(200));
    await expectRefused(student, video, 400);
  });

  it('completes an optional item and moves on', async () => {
    const video = await addVideo();
    const next = await addVideo();
    await makeOptional(video);
    const {token, studentId} = await enroll();

    await skip(token, video).expect(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(next);
    expect(await isDone(studentId, video)).toBe(true);
  });

  it('refuses an optional item ahead of unfinished lessons', async () => {
    await addVideo();
    await addVideo();
    const optional = await addVideo();
    await makeOptional(optional);
    await expectRefused(await enroll(), optional, 403);
  });

  it('allows any optional item when the course has no fixed order', async () => {
    await addVideo();
    await addVideo();
    const optional = await addVideo();
    await makeOptional(optional);
    const {token, studentId} = await enroll();
    await setLinear(false);

    await skip(token, optional).expect(ok(200));

    expect(await isDone(studentId, optional)).toBe(true);
  });

  it('completes a quiz with no question banks', async () => {
    const quiz = await addQuiz();
    const next = await addVideo();
    const {token, studentId} = await enroll();
    const progress = await db.getCollection<any>('progress');
    await progress.updateOne(
      {userId: new ObjectId(studentId)},
      {$set: {currentItem: new ObjectId(quiz)}},
    );

    await skip(token, quiz).expect(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(next);
    expect(await isDone(studentId, quiz)).toBe(true);
  });

  it('completes a quiz whose banks gave no questions', async () => {
    const video = await addVideo();
    const quiz = await addQuiz();
    const next = await addVideo();
    const {token, studentId} = await enroll();
    await complete(token, video);
    await recordAttempt(studentId, quiz, {questions: 0, remainingAttempts: 0});

    await skip(token, quiz).expect(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(next);
    expect(await isDone(studentId, quiz)).toBe(true);
  });

  it('moves on from a quiz with no attempts left without completing it', async () => {
    const video = await addVideo();
    const quiz = await addQuiz();
    const next = await addVideo();
    const {token, studentId} = await enroll();
    await complete(token, video);
    await recordAttempt(studentId, quiz, {questions: 1, remainingAttempts: 0});

    await skip(token, quiz).expect(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(next);
    expect(await isDone(studentId, quiz)).toBe(false);
  });

  it('still moves on from a lesson that is already complete', async () => {
    const video = await addVideo();
    const next = await addVideo();
    const {token, studentId} = await enroll();
    await complete(token, video);

    await skip(token, video).expect(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(next);
  });
});
