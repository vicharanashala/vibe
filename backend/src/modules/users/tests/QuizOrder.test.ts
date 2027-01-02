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
 * A quiz can be started once the student has reached it, and its result counts
 * only in the course it belongs to. Through the real endpoints; same harness as
 * courses/tests/ContentLocking.test.ts.
 */
describe('Quizzes in lesson order', () => {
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
    // short lock timeout. Wait until a course can be set up and taken.
    await vi.waitFor(
      async () => {
        await newCourse();
        const quiz = await addQuiz();
        const {token} = await enroll();
        await attempt(token, quiz).expect(ok(200));
      },
      {timeout: 60000, interval: 250},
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
          maxAttempts: 5,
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

  async function newCourse() {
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
  }

  beforeEach(newCourse);

  /** Starts and finishes a lesson, with extra fields in the stop request. */
  async function finish(
    token: string,
    itemId: string,
    extra: Record<string, unknown> = {},
  ) {
    const started = await start(token, itemId).expect(ok(200));
    return stop(
      token,
      itemId,
      started.body.watchItemId,
      sectionId,
      moduleId,
      extra,
    );
  }

  const attempt = (token: string, quizId: string, body: object = {}) =>
    as(token, request(app).post(`/quizzes/${quizId}/attempt`)).send(body);

  const submit = (token: string, quizId: string, attemptId: string) =>
    as(
      token,
      request(app).post(`/quizzes/${quizId}/attempt/${attemptId}/submit`),
    ).send({
      answers: [],
      courseId,
      courseVersionId: versionId,
      moduleId,
      sectionId,
      watchItemId: new ObjectId().toString(),
    });

  describe('starting a quiz', () => {
    it('is refused before the student reaches it', async () => {
      await addVideo();
      await addVideo();
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      const before = await progressOf(studentId);

      const refused = await attempt(token, quiz).expect(ok(403));

      expect(refused.body.message).toMatch(/finish the lesson before/i);
      expect(await progressOf(studentId)).toEqual(before);
      const metrics = await db.getCollection<any>('user_quiz_metrics');
      expect(await metrics.countDocuments({quizId: new ObjectId(quiz)})).toBe(
        0,
      );
    });

    it('is refused as well when a cohort the student is not in is sent', async () => {
      await addVideo();
      await addVideo();
      const quiz = await addQuiz();
      const {token} = await enroll();

      await attempt(token, quiz, {cohortId: new ObjectId().toString()}).expect(
        ok(403),
      );
    });

    it('works once the lesson before it is finished', async () => {
      const video = await addVideo();
      const quiz = await addQuiz();
      const {token} = await enroll();

      await finish(token, video).then(ok(200));

      await attempt(token, quiz).expect(ok(200));
    });

    it('works when the quiz is the first lesson', async () => {
      const quiz = await addQuiz();
      await addVideo();
      const {token} = await enroll();

      await attempt(token, quiz).expect(ok(200));
    });

    it('works in any order when the course does not enforce one', async () => {
      await addVideo();
      await addVideo();
      const quiz = await addQuiz();
      const {token} = await enroll();
      await setLinear(false);

      await attempt(token, quiz).expect(ok(200));
    });

    it('works again for a quiz the student has already attempted', async () => {
      const first = await addVideo();
      await addVideo();
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      const progress = await db.getCollection<any>('progress');
      const moveTo = (itemId: string) =>
        progress.updateOne(
          {userId: new ObjectId(studentId)},
          {$set: {currentItem: new ObjectId(itemId)}},
        );
      await moveTo(quiz);
      await attempt(token, quiz).expect(ok(200));
      await moveTo(first);

      await attempt(token, quiz).expect(ok(200));
    });

    it('is open to course staff', async () => {
      await addVideo();
      await addVideo();
      const quiz = await addQuiz();

      await attempt('test-token', quiz).expect(ok(200));
    });
  });

  describe('submitting a quiz', () => {
    it('completes the course after its last lesson', async () => {
      const video = await addVideo();
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      await finish(token, video).then(ok(200));
      const started = await attempt(token, quiz).expect(ok(200));

      await submit(token, quiz, started.body.attemptId).expect(ok(200));

      expect((await progressOf(studentId)).completed).toBe(true);
    });

    it('is refused for a course the quiz is not part of', async () => {
      await addVideo();
      await addVideo();
      const {token, studentId} = await enroll();
      const before = await progressOf(studentId);
      const mine = {courseId, versionId, moduleId, sectionId};
      await newCourse();
      const foreign = await addQuiz();
      // Enrolled in both courses, so only the course in the request is wrong.
      await admin(
        request(app).post(
          `/users/${studentId}/enrollments/courses/${courseId}/versions/${versionId}`,
        ),
      )
        .send({role: 'STUDENT'})
        .expect(200);
      ({courseId, versionId, moduleId, sectionId} = mine);
      const started = await attempt(token, foreign).expect(ok(200));

      await submit(token, foreign, started.body.attemptId).expect(ok(400));

      expect(await progressOf(studentId)).toEqual(before);
      const submissions = await db.getCollection<any>(
        'quiz_submission_results',
      );
      expect(
        await submissions.countDocuments({quizId: new ObjectId(foreign)}),
      ).toBe(0);
    });
  });
});
