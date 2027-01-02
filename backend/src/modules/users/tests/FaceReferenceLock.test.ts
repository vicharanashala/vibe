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
import {validate} from 'class-validator';
import {CourseController} from '#root/modules/courses/controllers/CourseController.js';
import {CourseVersionController} from '#root/modules/courses/controllers/CourseVersionController.js';
import {ItemController} from '#root/modules/courses/controllers/ItemController.js';
import {ModuleController} from '#root/modules/courses/controllers/ModuleController.js';
import {SectionController} from '#root/modules/courses/controllers/SectionController.js';
import {EnrollmentController} from '#root/modules/users/controllers/EnrollmentController.js';
import {ProgressController} from '#root/modules/users/controllers/ProgressController.js';
import {UserController} from '#root/modules/users/controllers/UserController.js';
import {ProjectController} from '#root/modules/projects/controllers/projectController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
import {
  GoogleSignUpBody,
  SignUpBody,
} from '#root/modules/auth/classes/validators/AuthValidators.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {currentUserChecker} from '#root/shared/functions/currentUserChecker.js';
import {UserRepository} from '#root/shared/database/providers/mongo/repositories/UserRepository.js';

// ProgressService reads the course settings through the app-wide container.
const app_ = vi.hoisted(() => ({container: null as any}));
vi.mock('#root/bootstrap/loadModules.js', async importOriginal => ({
  ...(await importOriginal<object>()),
  getContainer: () => app_.container,
}));

/**
 * A student saves their reference face once; after that only course staff can
 * clear it. Through the real endpoints; same harness as
 * courses/tests/ContentLocking.test.ts.
 */
describe('Reference face', {timeout: 30000}, () => {
  const App = Express();
  let app: any;
  let db: MongoDatabase;
  let courseId: string;
  let versionId: string;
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
        UserController,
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
    // short lock timeout. Wait until a course can be set up and a face saved.
    await vi.waitFor(
      async () => {
        await newCourse();
        const {token} = await enroll();
        await saveFace(token, face(1)).expect(ok(200));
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
  }

  beforeEach(newCourse);

  /** A made-up 128-number fingerprint, different for each person. */
  const face = (person: number) =>
    Array.from({length: 128}, (_, i) => Math.sin(person * 100 + i) / 10);

  const saveFace = (token: string, faceEmbedding: unknown, photo = 'photo') =>
    as(token, request(app).patch('/users/me/face-reference')).send({
      profileImage: `data:image/jpeg;base64,${photo}`,
      faceEmbedding,
    });

  const resetFace = (token: string, studentId: string) =>
    as(
      token,
      request(app).post(
        `/users/${studentId}/enrollments/courses/${courseId}/versions/${versionId}/reset-face`,
      ),
    );

  async function stored(userId: string) {
    const users = await db.getCollection<any>('users');
    const {profileImage, faceEmbedding} = await users.findOne({
      _id: new ObjectId(userId),
    });
    return {profileImage, faceEmbedding};
  }

  async function setStored(userId: string, fields: object) {
    const users = await db.getCollection<any>('users');
    await users.updateOne({_id: new ObjectId(userId)}, {$set: fields});
  }

  it('saves the first one', async () => {
    const {token, studentId} = await enroll();
    await saveFace(token, face(1), 'mine').expect(ok(200));
    expect(await stored(studentId)).toEqual({
      profileImage: 'data:image/jpeg;base64,mine',
      faceEmbedding: face(1),
    });
  });

  it('refuses a replacement and keeps the first one', async () => {
    const {token, studentId} = await enroll();
    await saveFace(token, face(1), 'mine').expect(ok(200));
    const res = await saveFace(token, face(2), 'theirs').expect(ok(409));
    expect(res.body.message).toMatch(/instructor/i);
    // Nor in small steps, or with a new photo only.
    const nearby = face(1).map(n => n + 0.001);
    await saveFace(token, nearby, 'nearby').expect(ok(409));
    await saveFace(token, face(1), 'theirs').expect(ok(409));
    expect(await stored(studentId)).toEqual({
      profileImage: 'data:image/jpeg;base64,mine',
      faceEmbedding: face(1),
    });
  });

  it('keeps only one of several saved at the same moment', async () => {
    const {token, studentId} = await enroll();
    const people = [1, 2, 3, 4, 5];
    const results = await Promise.all(
      people.map(p => saveFace(token, face(p), `photo${p}`)),
    );
    expect(results.map(r => r.status).sort()).toEqual([
      200, 409, 409, 409, 409,
    ]);
    const winner = people[results.findIndex(r => r.status === 200)];
    expect((await stored(studentId)).faceEmbedding).toEqual(face(winner));
  });

  it('accepts one from a student who only has an account picture', async () => {
    const {token, studentId} = await enroll();
    // As left by a Google sign-in, and by a reset.
    await setStored(studentId, {
      profileImage: 'https://example.test/picture.jpg',
      faceEmbedding: null,
    });
    await saveFace(token, face(1)).expect(ok(200));
    expect((await stored(studentId)).faceEmbedding).toEqual(face(1));
  });

  it('lets a student replace a stored one the apps cannot read', async () => {
    const {token, studentId} = await enroll();
    await setStored(studentId, {faceEmbedding: [0.1, 0.2]});
    await saveFace(token, face(1)).expect(ok(200));
    expect((await stored(studentId)).faceEmbedding).toEqual(face(1));
  });

  it('accepts only 128 numbers', async () => {
    const {token, studentId} = await enroll();
    const wrong = [
      face(1).slice(1),
      [...face(1), 0],
      face(1).map(String),
      [...face(1).slice(1), null],
      null,
      undefined,
    ];
    for (const faceEmbedding of wrong) {
      await saveFace(token, faceEmbedding).expect(ok(400));
    }
    expect((await stored(studentId)).faceEmbedding ?? null).toBeNull();
  });

  it('can be saved again after staff reset it, and the reset is logged', async () => {
    const {token, studentId} = await enroll();
    const teacher = await enroll('INSTRUCTOR');
    await saveFace(token, face(1)).expect(ok(200));
    const before = new Date();
    await resetFace(teacher.token, studentId).expect(ok(200));
    expect(await stored(studentId)).toEqual({
      profileImage: null,
      faceEmbedding: null,
    });

    const logs = await db.getCollection<any>('auditTrails');
    const [log, ...others] = await logs
      .find({
        'context.userId': new ObjectId(studentId),
        'changes.after.faceEmbedding': {$exists: true},
      })
      .toArray();
    expect(others).toEqual([]);
    expect(log.actor.id.toString()).toBe(teacher.studentId);
    expect(log.changes.after).toEqual({
      profileImage: null,
      faceEmbedding: null,
    });
    expect(log.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());

    await saveFace(token, face(2)).expect(ok(200));
    await saveFace(token, face(3)).expect(ok(409));
    expect((await stored(studentId)).faceEmbedding).toEqual(face(2));
  });

  it('cannot be reset by a student, or by staff for themselves', async () => {
    const student = await enroll();
    const classmate = await enroll();
    const manager = await enroll('MANAGER');
    for (const {token} of [student, manager]) {
      await saveFace(token, face(1)).expect(ok(200));
    }
    await resetFace(student.token, student.studentId).expect(ok(403));
    await resetFace(classmate.token, student.studentId).expect(ok(403));
    await resetFace(manager.token, manager.studentId).expect(ok(403));
    for (const {studentId} of [student, manager]) {
      expect((await stored(studentId)).faceEmbedding).toEqual(face(1));
    }
    await resetFace(manager.token, student.studentId).expect(ok(200));
  });
});

describe('Reference face sent when signing up', () => {
  const problems = async (body: object) =>
    (await validate(body)).map(e => e.property);

  it.each([
    ['email', SignUpBody, {password: 'Str0ng-enough!'}],
    ['Google', GoogleSignUpBody, {}],
  ])('is optional, but must be 128 numbers (%s)', async (_, Body, extra) => {
    const body = (faceEmbedding?: unknown) =>
      Object.assign(new Body(), {
        email: 'student@example.test',
        firstName: 'Student',
        lastName: 'Account',
        ...extra,
        faceEmbedding,
      });
    expect(await problems(body())).not.toContain('faceEmbedding');
    expect(await problems(body(Array(128).fill(0.1)))).not.toContain(
      'faceEmbedding',
    );
    expect(await problems(body([0.1, 0.2]))).toContain('faceEmbedding');
    expect(await problems(body(Array(129).fill(0.1)))).toContain(
      'faceEmbedding',
    );
  });
});
