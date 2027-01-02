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

const ATTEMPT_ID = new ObjectId().toString();

/**
 * Finishing a lesson moves the student to the next one in the course's own
 * order, whatever the client sends. Through the real endpoints; same harness as
 * courses/tests/ContentLocking.test.ts.
 */
describe('Next lesson after finishing one', () => {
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

  /** Records a passed submission, which finishing a quiz needs. */
  async function passQuiz(studentId: string, quizId: string) {
    const submissions = await db.getCollection<any>('quiz_submission_results');
    await submissions.insertOne({
      userId: new ObjectId(studentId),
      quizId: new ObjectId(quizId),
      attemptId: new ObjectId(ATTEMPT_ID),
      gradingResult: {gradingStatus: 'PASSED'},
    });
  }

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

  /** A video in a course of its own; the main course stays the current one. */
  async function videoInAnotherCourse(): Promise<string> {
    const mine = {courseId, versionId, moduleId, sectionId};
    await newCourse();
    const video = await addVideo();
    ({courseId, versionId, moduleId, sectionId} = mine);
    return video;
  }

  it.each([true, false])(
    'ignores a later lesson sent by the client (linear: %s)',
    async linear => {
      const first = await addVideo();
      const second = await addVideo();
      await addVideo();
      const last = await addVideo();
      const {token, studentId} = await enroll();
      await setLinear(linear);

      await finish(token, first, {nextItemId: last}).then(ok(200));

      expect(await progressOf(studentId)).toEqual({
        currentItem: second,
        completed: false,
      });
    },
  );

  it('ignores a lesson from another course', async () => {
    const first = await addVideo();
    const second = await addVideo();
    const foreign = await videoInAnotherCourse();
    const {token, studentId} = await enroll();

    await finish(token, first, {nextItemId: foreign}).then(ok(200));

    expect((await progressOf(studentId)).currentItem).toBe(second);
  });

  it('moves into the next section with the right section recorded', async () => {
    const first = await addVideo();
    const nextSection = await addSection();
    const second = await addVideo(nextSection);
    const {token, studentId} = await enroll();

    await finish(token, first, {nextItemId: second}).then(ok(200));

    const progress = await progressRepo.findProgress(
      studentId,
      courseId,
      versionId,
    );
    expect(progress?.currentItem?.toString()).toBe(second);
    expect(progress?.currentSection?.toString()).toBe(nextSection);
  });

  it('completes the course only after its last lesson', async () => {
    const first = await addVideo();
    const last = await addVideo();
    const {token, studentId} = await enroll();

    await finish(token, first, {nextItemId: last}).then(ok(200));
    expect((await progressOf(studentId)).completed).toBe(false);

    // A next lesson sent with the last one must not keep the course open.
    await finish(token, last, {nextItemId: first}).then(ok(200));
    expect((await progressOf(studentId)).completed).toBe(true);
  });

  describe('a lesson that is not at the given place', () => {
    async function expectRefused(
      itemId: string,
      section: string,
      mod: string,
      student: {token: string; studentId: string},
    ) {
      const before = await progressOf(student.studentId);
      await stop(
        student.token,
        itemId,
        new ObjectId().toString(),
        section,
        mod,
        {attemptId: ATTEMPT_ID},
      ).then(ok(400));
      expect(await progressOf(student.studentId)).toEqual(before);
    }

    it('is refused when it belongs to another course', async () => {
      await addVideo();
      const foreign = await videoInAnotherCourse();
      await expectRefused(foreign, sectionId, moduleId, await enroll());
    });

    it('is refused in the wrong section', async () => {
      const first = await addVideo();
      const otherSection = await addSection();
      await addVideo(otherSection);
      await expectRefused(first, otherSection, moduleId, await enroll());
    });

    it('is refused in an unknown module, and does not complete the course', async () => {
      const quiz = await addQuiz();
      await addVideo();
      const student = await enroll();
      await passQuiz(student.studentId, quiz);
      await expectRefused(quiz, sectionId, new ObjectId().toString(), student);
    });
  });
});
