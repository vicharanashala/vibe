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

// ProgressService reads the course settings through the app-wide container.
const app_ = vi.hoisted(() => ({container: null as any}));
vi.mock('#root/bootstrap/loadModules.js', async importOriginal => ({
  ...(await importOriginal<object>()),
  getContainer: () => app_.container,
}));

/**
 * Quizzes are open to people enrolled in the course version they belong to, and
 * attempts are recorded in the student's own cohort. Through the real
 * endpoints; same harness as courses/tests/ContentLocking.test.ts.
 */
describe('Quiz access', () => {
  const App = Express();
  let app: any;
  let db: MongoDatabase;
  let courseId: string;
  let versionId: string;
  let moduleId: string;
  let sectionId: string;
  let userRepo: UserRepository;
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

  const attempt = (token: string, quizId: string, body: object = {}) =>
    as(token, request(app).post(`/quizzes/${quizId}/attempt`)).send(body);

  const save = (
    token: string,
    quizId: string,
    attemptId: string,
    body: object = {},
  ) =>
    as(
      token,
      request(app).post(`/quizzes/${quizId}/attempt/${attemptId}/save`),
    ).send({answers: [], ...body});

  const submit = (
    token: string,
    quizId: string,
    attemptId: string,
    body: object = {},
  ) =>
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
      ...body,
    });

  /** Changes the student's enrollment in the current course version. */
  async function setEnrollment(studentId: string, fields: object) {
    const enrollments = await db.getCollection<any>('enrollment');
    const result = await enrollments.updateOne(
      {
        userId: {$in: [studentId, new ObjectId(studentId)]},
        courseVersionId: new ObjectId(versionId),
      },
      {$set: fields},
    );
    expect(result.matchedCount).toBe(1);
  }

  /** Puts the student in a cohort, as enrolling through it does. */
  async function joinCohort(studentId: string, cohortId: string) {
    await setEnrollment(studentId, {cohortId: new ObjectId(cohortId)});
    const progress = await db.getCollection<any>('progress');
    const result = await progress.updateOne(
      {
        userId: {$in: [studentId, new ObjectId(studentId)]},
        courseVersionId: new ObjectId(versionId),
      },
      {$set: {cohortId: new ObjectId(cohortId)}},
    );
    expect(result.matchedCount).toBe(1);
  }

  const recordsOf = async (collection: string, userId: string) =>
    (await db.getCollection<any>(collection))
      .find({userId: new ObjectId(userId)})
      .toArray();

  /** Starts, saves and submits one attempt. */
  async function takeQuiz(token: string, quizId: string, body: object = {}) {
    const started = await attempt(token, quizId, body).expect(ok(200));
    const {attemptId} = started.body;
    await save(token, quizId, attemptId, body).expect(ok(200));
    await submit(token, quizId, attemptId, body).expect(ok(200));
  }

  it('is open to an enrolled student', async () => {
    const quiz = await addQuiz();
    const {token} = await enroll();
    await takeQuiz(token, quiz);
  });

  it('is closed to someone who is not enrolled', async () => {
    const quiz = await addQuiz();
    await newCourse();
    // Enrolled, but in another course.
    const {token, studentId} = await enroll();

    await attempt(token, quiz).expect(ok(403));

    expect(await recordsOf('quiz_attempts', studentId)).toEqual([]);
    expect(await recordsOf('user_quiz_metrics', studentId)).toEqual([]);
  });

  it.each([
    ['has been unenrolled', {isDeleted: true, status: 'INACTIVE'}],
    ['has an inactive enrollment', {status: 'INACTIVE'}],
  ])('is closed to a student who %s', async (_, fields) => {
    const quiz = await addQuiz();
    const {token, studentId} = await enroll();
    const started = await attempt(token, quiz).expect(ok(200));
    await setEnrollment(studentId, fields);

    await attempt(token, quiz).expect(ok(403));
    await save(token, quiz, started.body.attemptId).expect(ok(403));
    await submit(token, quiz, started.body.attemptId).expect(ok(403));
  });

  it.each(['INSTRUCTOR', 'MANAGER', 'TA', 'STAFF'])(
    'is open to a course member with the role %s',
    async role => {
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      await setEnrollment(studentId, {role});
      await attempt(token, quiz).expect(ok(200));
    },
  );

  it('is closed to an instructor of another course', async () => {
    const quiz = await addQuiz();
    await newCourse();
    const {token} = await enroll('INSTRUCTOR');
    await attempt(token, quiz).expect(ok(403));
  });

  describe('for a student in a cohort', () => {
    const cohort = () => new ObjectId().toString();

    it.each([
      ['sending their cohort', true],
      ['sending no cohort', false],
    ])('works %s', async (_, sendsCohort) => {
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      const cohortId = cohort();
      await joinCohort(studentId, cohortId);
      await takeQuiz(token, quiz, sendsCohort ? {cohortId} : {});
    });

    it('records every attempt in their own cohort', async () => {
      const quiz = await addQuiz();
      const {token, studentId} = await enroll();
      const own = cohort();
      await joinCohort(studentId, own);

      await takeQuiz(token, quiz, {cohortId: own});
      await takeQuiz(token, quiz, {cohortId: cohort()});
      await takeQuiz(token, quiz, {cohortId: cohort()});

      const records = await recordsOf('user_quiz_metrics', studentId);
      expect(records.map(r => r.cohortId.toString())).toEqual([own]);
    });
  });

  it('ignores a cohort sent by a student who is in none', async () => {
    const quiz = await addQuiz();
    const {token, studentId} = await enroll();

    await takeQuiz(token, quiz);
    await takeQuiz(token, quiz, {cohortId: new ObjectId().toString()});

    expect(await recordsOf('user_quiz_metrics', studentId)).toHaveLength(1);
  });
});
