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
 * The quiz results export holds students' names and answers, so it is for
 * admins and the staff of the quiz's course only. Through the real endpoint;
 * same harness as courses/tests/ContentLocking.test.ts.
 */
describe('Quiz results export', () => {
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

  const exportResults = (token: string, quizId: string) =>
    as(token, request(app).get(`/quizzes/${quizId}/attempts/export`));

  /** Records an attempt in which the student answered one question. */
  async function addAnswer(studentId: string, quizId: string, text: string) {
    const questionId = new ObjectId();
    const attempts = await db.getCollection<any>('quiz_attempts');
    const questions = await db.getCollection<any>('questions');
    await questions.insertOne({
      _id: questionId,
      type: 'DESCRIPTIVE',
      text: 'What did you learn?',
    });
    await attempts.insertOne({
      userId: new ObjectId(studentId),
      quizId: new ObjectId(quizId),
      questionDetails: [{questionId}],
      answers: [
        {questionId, questionType: 'DESCRIPTIVE', answer: {answerText: text}},
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  let quiz: string;
  let answer: string;

  beforeEach(async () => {
    quiz = await addQuiz();
    answer = faker.lorem.sentence();
    const {studentId} = await enroll();
    await addAnswer(studentId, quiz, answer);
  });

  async function expectRefused(token: string) {
    const res = await exportResults(token, quiz).expect(ok(403));
    expect(res.text).not.toContain(answer);
  }

  it('is given to an admin', async () => {
    const res = await exportResults('test-token', quiz).expect(ok(200));
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('Student Account');
    expect(res.text).toContain(answer);
  });

  it.each(['INSTRUCTOR', 'MANAGER', 'TA'])(
    'is given to the role %s in the course',
    async role => {
      const {token, studentId} = await enroll();
      await setEnrollment(studentId, {role});
      const res = await exportResults(token, quiz).expect(ok(200));
      expect(res.text).toContain(answer);
    },
  );

  it('is refused to a student of the course', async () => {
    const {token} = await enroll();
    await expectRefused(token);
  });

  it.each(['STUDENT', 'INSTRUCTOR', 'MANAGER', 'TA'])(
    'is refused to the role %s in another course',
    async role => {
      await newCourse();
      const {token, studentId} = await enroll();
      await setEnrollment(studentId, {role});
      await expectRefused(token);
    },
  );

  it('is refused without signing in', async () => {
    const res = await request(app).get(`/quizzes/${quiz}/attempts/export`);
    expect(res.status).toBe(401);
    expect(res.text).not.toContain(answer);
  });

  it('answers 404 for a quiz that does not exist', async () => {
    await exportResults('test-token', new ObjectId().toString()).expect(
      ok(404),
    );
  });
});
