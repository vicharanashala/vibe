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
import {QuizController} from '#root/modules/quizzes/controllers/QuizController.js';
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
 * Resetting a student's attempts gives them the quiz's full limit again.
 * Through the real endpoints; same harness as
 * courses/tests/ContentLocking.test.ts.
 */
describe('Reset quiz attempts', () => {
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
        QuizController,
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

  /** Sets the limit directly; -1 is unlimited. */
  async function setLimit(quizId: string, maxAttempts: number) {
    const quizzes = await db.getCollection<any>('quizzes');
    await quizzes.updateOne(
      {_id: new ObjectId(quizId)},
      {$set: {'details.maxAttempts': maxAttempts}},
    );
  }

  const metricsOf = async (studentId: string, quizId: string) => {
    const metrics = await db.getCollection<any>('user_quiz_metrics');
    return metrics
      .find({
        userId: new ObjectId(studentId),
        quizId: new ObjectId(quizId),
      })
      .toArray();
  };

  const reset = (token: string, quizId: string, studentId: string) =>
    as(
      token,
      request(app).post(
        `/quizzes/quiz/${quizId}/user/${studentId}/reset-attempts`,
      ),
    );

  /** Saves the quiz as the editor does, with these details changed. */
  async function editQuiz(quizId: string, changes: object = {}) {
    const quizzes = await db.getCollection<any>('quizzes');
    const quiz = await quizzes.findOne({_id: new ObjectId(quizId)});
    await admin(
      request(app).put(
        `/courses/${courseId}/versions/${versionId}/items/${quizId}`,
      ),
    )
      .send({
        name: faker.commerce.productName(),
        description: 'An edited quiz',
        type: ItemType.QUIZ,
        details: {...quiz.details, ...changes},
      })
      .expect(ok(200));
  }

  /** Moves the student to a new cohort; returns the body that names it. */
  async function joinCohort(studentId: string): Promise<{cohortId: string}> {
    const cohortId = new ObjectId();
    const enrollments = await db.getCollection<any>('enrollment');
    const result = await enrollments.updateOne(
      {
        userId: {$in: [studentId, new ObjectId(studentId)]},
        courseVersionId: new ObjectId(versionId),
      },
      {$set: {cohortId}},
    );
    expect(result.matchedCount).toBe(1);
    return {cohortId: cohortId.toString()};
  }

  /** Starts attempts until the quiz refuses; returns how many it allowed. */
  async function useAllAttempts(
    token: string,
    quizId: string,
    body: object = {},
  ): Promise<number> {
    for (let used = 0; used < 10; used++) {
      const res = await attempt(token, quizId, body);
      if (res.status === 400) {
        expect(res.body.message).toMatch(/no available attempts left/i);
        return used;
      }
      ok(200)(res);
    }
    throw new Error('The quiz never ran out of attempts');
  }

  it('lets the student take the quiz again, up to the limit', async () => {
    const quiz = await addQuiz();
    await setLimit(quiz, 2);
    const {token, studentId} = await enroll();
    await useAllAttempts(token, quiz);

    await reset('test-token', quiz, studentId).expect(ok(200));

    expect((await metricsOf(studentId, quiz))[0].remainingAttempts).toBe(2);
    expect(await useAllAttempts(token, quiz)).toBe(2);
  });

  it('changes nothing else in the record', async () => {
    const quiz = await addQuiz();
    await setLimit(quiz, 2);
    const {token, studentId} = await enroll();
    await useAllAttempts(token, quiz);
    const [before] = await metricsOf(studentId, quiz);
    expect(before.attempts.length).toBeGreaterThan(0);

    await reset('test-token', quiz, studentId).expect(ok(200));

    expect(await metricsOf(studentId, quiz)).toEqual([
      {
        ...before,
        remainingAttempts: 2,
        attemptsBeforeReset: before.attempts.length,
      },
    ]);
  });

  it('resets a student who takes the quiz in a cohort', async () => {
    const quiz = await addQuiz();
    await setLimit(quiz, 2);
    const {token, studentId} = await enroll();
    const cohort = await joinCohort(studentId);
    await useAllAttempts(token, quiz, cohort);
    expect((await metricsOf(studentId, quiz))[0].cohortId.toString()).toBe(
      cohort.cohortId,
    );

    await reset('test-token', quiz, studentId).expect(ok(200));

    expect(await useAllAttempts(token, quiz, cohort)).toBe(2);
  });

  it('leaves other students and other quizzes alone', async () => {
    // Free order, so the second quiz can be taken without finishing the first.
    const settings = await db.getCollection<any>('courseSettings');
    await settings.updateOne(
      {courseVersionId: new ObjectId(versionId)},
      {$set: {'settings.linearProgressionEnabled': false}},
    );
    const quiz = await addQuiz();
    const otherQuiz = await addQuiz();
    await setLimit(quiz, 1);
    await setLimit(otherQuiz, 1);
    const student = await enroll();
    const classmate = await enroll();
    await useAllAttempts(student.token, quiz);
    await useAllAttempts(student.token, otherQuiz);
    await useAllAttempts(classmate.token, quiz);

    await reset('test-token', quiz, student.studentId).expect(ok(200));

    expect(await useAllAttempts(student.token, otherQuiz)).toBe(0);
    expect(await useAllAttempts(classmate.token, quiz)).toBe(0);
    expect(await useAllAttempts(student.token, quiz)).toBe(1);
  });

  it('keeps an unlimited quiz unlimited', async () => {
    const quiz = await addQuiz();
    await setLimit(quiz, -1);
    const {token, studentId} = await enroll();
    await attempt(token, quiz).expect(ok(200));

    await reset('test-token', quiz, studentId).expect(ok(200));

    expect((await metricsOf(studentId, quiz))[0].remainingAttempts).toBe(-1);
    await attempt(token, quiz).expect(ok(200));
  });

  it('answers 404 when the student has not taken the quiz', async () => {
    const quiz = await addQuiz();
    const {studentId} = await enroll();
    await reset('test-token', quiz, studentId).expect(ok(404));
  });

  it('works for an instructor of the course, not for a student', async () => {
    const quiz = await addQuiz();
    await setLimit(quiz, 1);
    const {token, studentId} = await enroll();
    const instructor = await enroll('INSTRUCTOR');
    await useAllAttempts(token, quiz);

    await reset(token, quiz, studentId).expect(ok(403));
    expect(await useAllAttempts(token, quiz)).toBe(0);

    await reset(instructor.token, quiz, studentId).expect(ok(200));
    expect(await useAllAttempts(token, quiz)).toBe(1);
  });

  describe('when the quiz is edited later', () => {
    it('keeps a reset when the limit stays the same', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 2);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);
      await reset('test-token', quiz, studentId).expect(ok(200));
      const before = await metricsOf(studentId, quiz);

      await editQuiz(quiz);

      expect(await metricsOf(studentId, quiz)).toEqual(before);
      expect(await useAllAttempts(token, quiz)).toBe(2);
    });

    it('counts only the attempts since the reset towards a new limit', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 2);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);
      await reset('test-token', quiz, studentId).expect(ok(200));
      await attempt(token, quiz).expect(ok(200));

      await editQuiz(quiz, {maxAttempts: 4});

      expect(await useAllAttempts(token, quiz)).toBe(3);
    });

    it('counts every attempt towards a new limit without a reset', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 2);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);

      await editQuiz(quiz, {maxAttempts: 5});

      const [{attempts}] = await metricsOf(studentId, quiz);
      expect(await useAllAttempts(token, quiz)).toBe(5 - attempts.length);
    });

    it('leaves none, not fewer, when the new limit is already used up', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 3);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);

      await editQuiz(quiz, {maxAttempts: 1});
      expect((await metricsOf(studentId, quiz))[0].remainingAttempts).toBe(0);

      // Putting the limit back gives no extra attempts.
      await editQuiz(quiz, {maxAttempts: 3});
      expect(await useAllAttempts(token, quiz)).toBe(0);
    });

    it('counts each cohort separately', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 3);
      const {token, studentId} = await enroll();
      const first = await joinCohort(studentId);
      await useAllAttempts(token, quiz, first);
      const second = await joinCohort(studentId);
      await attempt(token, quiz, second).expect(ok(200));

      await editQuiz(quiz, {maxAttempts: 5});

      const records = await metricsOf(studentId, quiz);
      expect(records).toHaveLength(2);
      for (const {attempts, remainingAttempts} of records) {
        expect(remainingAttempts).toBe(5 - attempts.length);
      }
    });

    it('can switch between limited and unlimited', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 1);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);

      await editQuiz(quiz, {maxAttempts: -1});
      expect((await metricsOf(studentId, quiz))[0].remainingAttempts).toBe(-1);
      await attempt(token, quiz).expect(ok(200));

      await editQuiz(quiz, {maxAttempts: 4});
      const [{attempts}] = await metricsOf(studentId, quiz);
      expect(await useAllAttempts(token, quiz)).toBe(4 - attempts.length);
    });

    it('starts from zero after the course progress is reset', async () => {
      const quiz = await addQuiz();
      await setLimit(quiz, 2);
      const {token, studentId} = await enroll();
      await useAllAttempts(token, quiz);
      await reset('test-token', quiz, studentId).expect(ok(200));
      await admin(
        request(app).patch(
          `/users/${studentId}/progress/courses/${courseId}/versions/${versionId}/reset`,
        ),
      )
        .send({})
        .expect(ok(200));
      expect((await metricsOf(studentId, quiz))[0].attempts).toEqual([]);

      await editQuiz(quiz, {maxAttempts: 3});

      expect((await metricsOf(studentId, quiz))[0].remainingAttempts).toBe(3);
    });
  });
});
