import Express from 'express';
import {
  RoutingControllersOptions,
  useContainer,
  useExpressServer,
} from 'routing-controllers';
import request from 'supertest';
import {faker} from '@faker-js/faker';
import {Container} from 'inversify';
import {describe, it, expect, beforeAll, vi} from 'vitest';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {coursesContainerModules} from '#root/modules/courses/index.js';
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
import {CourseController} from '#root/modules/courses/controllers/CourseController.js';
import {CourseVersionController} from '#root/modules/courses/controllers/CourseVersionController.js';
import {ModuleController} from '#root/modules/courses/controllers/ModuleController.js';
import {SectionController} from '#root/modules/courses/controllers/SectionController.js';
import {ItemController} from '#root/modules/courses/controllers/ItemController.js';
import {EnrollmentController} from '#root/modules/users/controllers/EnrollmentController.js';
import {UserController} from '#root/modules/users/controllers/UserController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {currentUserChecker} from '#root/shared/functions/currentUserChecker.js';
import {UserRepository} from '#root/shared/database/providers/mongo/repositories/UserRepository.js';

const TEACHING_ROLES = ['INSTRUCTOR', 'MANAGER', 'TA'];

describe('Face photo: who can remove or replace it, real HTTP', () => {
  const App = Express();
  let app: any;
  let courseId: string;
  let versionId: string;
  let studentId: string;
  let userRepo: UserRepository;
  const tokenToUserId = new Map<string, string>();
  const embedding = Array.from({length: 128}, (_, i) => i / 128);
  const friend = Array.from({length: 128}, (_, i) => (127 - i) / 128);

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
    const inversifyAdapter = new InversifyAdapter(container);
    useContainer(inversifyAdapter);
    const db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
    await db.connect();

    userRepo = container.get<UserRepository>(GLOBAL_TYPES.UserRepo);
    vi.spyOn(
      FirebaseAuthService.prototype,
      'getCurrentUserFromToken',
    ).mockImplementation(async (token: string) => {
      const userId = tokenToUserId.get(token);
      if (!userId) throw new Error(`No mocked identity for token "${token}"`);
      return await userRepo.findById(userId);
    });

    const options: RoutingControllersOptions = {
      controllers: [
        CourseController,
        CourseVersionController,
        ModuleController,
        SectionController,
        ItemController,
        EnrollmentController,
        UserController,
        CourseSettingController,
      ],
      authorizationChecker: async action =>
        !!action.request.headers['authorization']?.split(' ')[1],
      currentUserChecker,
      defaultErrorHandler: true,
      validation: true,
    };
    app = useExpressServer(App, options);

    const adminId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Site',
      lastName: 'Admin',
      roles: 'admin',
    } as any);
    tokenToUserId.set('admin', adminId);

    [courseId, versionId] = await createCourse('Face Photo Course');

    studentId = await enrolledUser('student', 'STUDENT');
    for (const role of [...TEACHING_ROLES, 'STAFF']) {
      await enrolledUser(role, role);
    }

    // Teaches another course, not this one.
    const [thisCourse, thisVersion] = [courseId, versionId];
    [courseId, versionId] = await createCourse('Another Course');
    await enrolledUser('otherTeacher', 'MANAGER');
    [courseId, versionId] = [thisCourse, thisVersion];
  }, 120000);

  async function createCourse(name: string): Promise<[string, string]> {
    const courseRes = await request(app)
      .post('/courses')
      .send({
        name,
        description: 'Who may remove a saved face photo',
        versionName: 'Version 1',
        versionDescription: 'Initial version',
      })
      .set('Authorization', 'Bearer admin')
      .expect(201);
    const versionRes = await request(app)
      .post(`/courses/${courseRes.body._id}/versions`)
      .send({version: '1.0', description: 'v1'})
      .set('Authorization', 'Bearer admin')
      .expect(201);
    return [courseRes.body._id, versionRes.body._id];
  }

  /** A user with this role in the course, signed in with `token`. */
  async function enrolledUser(token: string, role: string) {
    const id = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Test',
      lastName: 'User',
      roles: 'user',
    } as any);
    tokenToUserId.set(token, id);
    await request(app)
      .post(
        `/users/${id}/enrollments/courses/${courseId}/versions/${versionId}`,
      )
      .set('Authorization', 'Bearer admin')
      .send({role})
      .expect(200);
    return id;
  }

  const savePhoto = (faceEmbedding: number[]) =>
    request(app)
      .patch('/users/me/face-reference')
      .set('Authorization', 'Bearer student')
      .send({
        profileImage: 'data:image/png;base64,iVBORw0KGgo=',
        faceEmbedding,
      });

  const resetPhoto = (token: string, userId = studentId) =>
    request(app)
      .post(
        `/users/${userId}/enrollments/courses/${courseId}/versions/${versionId}/reset-face`,
      )
      .set('Authorization', `Bearer ${token}`);

  const savedPhoto = async () =>
    (await userRepo.findById(studentId)).faceEmbedding;

  it('a student saves a first photo, but cannot replace it', async () => {
    await savePhoto(embedding).expect(200);
    await savePhoto(friend).expect(403);
    expect(await savedPhoto()).toEqual(embedding);
    // A retry of the same photo, after a lost response, is not an error.
    await savePhoto(embedding).expect(200);
  });

  it.each(['STAFF', 'student', 'otherTeacher'])(
    '%s cannot reset the photo',
    async token => {
      await resetPhoto(token).expect(403);
      expect(await savedPhoto()).toEqual(embedding);
    },
  );

  it.each([...TEACHING_ROLES, 'admin'])(
    '%s can, and the student then saves a new one',
    async token => {
      await resetPhoto(token).expect(200);
      expect(await savedPhoto()).toBeNull();
      await savePhoto(embedding).expect(200);
      expect(await savedPhoto()).toEqual(embedding);
    },
  );

  it.each(TEACHING_ROLES)('%s cannot reset their own photo', async token => {
    const own = tokenToUserId.get(token);
    await userRepo.edit(own, {faceEmbedding: embedding});
    await resetPhoto(token, own).expect(403);
    expect((await userRepo.findById(own)).faceEmbedding).toEqual(embedding);
  });

  it('two first photos at once: only one is saved', async () => {
    await resetPhoto('admin').expect(200);
    const results = await Promise.all([
      savePhoto(embedding),
      savePhoto(friend),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 403]);
  });
});
