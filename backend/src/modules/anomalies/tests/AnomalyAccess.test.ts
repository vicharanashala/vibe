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
import {AnomalyController} from '../controllers/AnomalyController.js';
import {CloudStorageService} from '../services/CloudStorageService.js';
import {ProjectController} from '#root/modules/projects/controllers/projectController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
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
 * Proctoring incidents are reported by people taking the course. Through the
 * real endpoints; same harness as courses/tests/ContentLocking.test.ts.
 */
describe('Reporting a proctoring incident', () => {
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

    // No file storage in tests.
    vi.spyOn(CloudStorageService.prototype, 'uploadAnomaly').mockResolvedValue(
      'incident-file',
    );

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
        AnomalyController,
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
    // short lock timeout. Wait until a course can be set up and reported on.
    await vi.waitFor(
      async () => {
        await newCourse();
        const {token} = await enroll();
        await reportImage(token).expect(ok(201));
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

  const incident = () => ({
    type: 'NO_FACE',
    courseId,
    versionId,
    itemId: new ObjectId().toString(),
  });

  /** As the apps send it: a form with the details and a photo. */
  const reportImage = (token: string, fields = incident()) =>
    as(token, request(app).post('/anomalies/record/image'))
      .field(fields)
      .attach('image', Buffer.from('photo'), {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      });

  const reportAudio = (token: string, fields = incident()) =>
    as(token, request(app).post('/anomalies/record/audio'))
      .field({...fields, type: 'VOICE_DETECTION'})
      .attach('audio', Buffer.from('sound'), {
        filename: 'sound.webm',
        contentType: 'audio/webm',
      });

  const routes = [
    ['image', reportImage],
    ['audio', reportAudio],
  ] as const;

  describe.each(routes)('with %s', (_kind, report) => {
    it.each(['STUDENT', 'STAFF', 'TA', 'INSTRUCTOR', 'MANAGER'])(
      'is open to the role %s in the course',
      async role => {
        const {token, studentId} = await enroll();
        await setEnrollment(studentId, {role});
        const res = await report(token).expect(ok(201));
        expect(res.body).toMatchObject({
          courseId,
          versionId,
          userId: studentId,
        });
      },
    );

    it('is open to an admin', async () => {
      await report('test-token').expect(ok(201));
    });

    it('is refused to someone not enrolled in the course', async () => {
      const {token, studentId} = await enroll();
      const own = {courseId, versionId};
      await newCourse();
      await report(token).expect(ok(403));
      await report(token, {...incident(), courseId: own.courseId}).expect(
        ok(403),
      );
      await report(token, {...incident(), versionId: own.versionId}).expect(
        ok(403),
      );

      const anomalies = await db.getCollection<any>('anomaly_records');
      expect(
        await anomalies.countDocuments({userId: new ObjectId(studentId)}),
      ).toBe(0);
    });

    it('is refused once the enrollment is inactive', async () => {
      const {token, studentId} = await enroll();
      await setEnrollment(studentId, {status: 'INACTIVE'});
      await report(token).expect(ok(403));
    });
  });

  it('accepts an enrollment that has no status', async () => {
    const {token, studentId} = await enroll();
    await setEnrollment(studentId, {status: null});
    await reportImage(token).expect(ok(201));
  });

  it('works without a photo', async () => {
    const {token} = await enroll();
    await as(token, request(app).post('/anomalies/record/image'))
      .send(incident())
      .expect(ok(201));
  });

  it('does not let a student read or delete reports', async () => {
    const {token} = await enroll();
    const {body} = await reportImage(token).expect(ok(201));
    const course = `/anomalies/course/${courseId}/version/${versionId}`;
    await as(token, request(app).get(course)).expect(ok(403));
    await as(token, request(app).delete(`/anomalies/${body._id}`))
      .send({courseId, versionId})
      .expect(ok(403));
  });
});
