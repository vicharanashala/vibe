import {coursesContainerModules, coursesModuleOptions} from '../index.js';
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
import request from 'supertest';
import {faker} from '@faker-js/faker';
import {describe, it, expect, beforeAll, vi} from 'vitest';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {Container} from 'inversify';
import {setContainer} from '#root/bootstrap/loadModules.js';
import {CourseController} from '../controllers/CourseController.js';
import {CourseVersionController} from '../controllers/CourseVersionController.js';
import {ItemController} from '../controllers/ItemController.js';
import {ModuleController} from '../controllers/ModuleController.js';
import {SectionController} from '../controllers/SectionController.js';
import {EnrollmentController} from '#root/modules/users/controllers/EnrollmentController.js';
import {ProgressController} from '#root/modules/users/controllers/ProgressController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {currentUserChecker} from '#root/shared/functions/currentUserChecker.js';
import {UserRepository} from '#root/shared/database/providers/mongo/repositories/UserRepository.js';
import {ItemType} from '#root/shared/interfaces/models.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {ProgressRepository} from '#root/shared/database/providers/mongo/repositories/ProgressRepository.js';

const controllers: Function[] = [
  CourseController,
  CourseVersionController,
  ModuleController,
  SectionController,
  ItemController,
  EnrollmentController,
  ProgressController,
  CourseSettingController,
];

describe('Strict mode (per-module/section/item opt-out)', () => {
  const App = Express();
  let app: any;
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
    setContainer(container);
    useContainer(new InversifyAdapter(container));
    const db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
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
      controllers,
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

  async function seedCourse() {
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
    const mod = await admin(
      request(app).post(`/courses/versions/${versionId}/modules`),
    )
      .send({
        name: faker.commerce.productName(),
        description: faker.commerce.productDescription(),
      })
      .expect(ok(201));
    moduleId = mod.body.version.modules[0].moduleId.toString();
    sectionId = await addSection();
  }

  async function addSection(modId = moduleId): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${modId}/sections`,
      ),
    )
      .send({
        name: faker.commerce.productName(),
        description: faker.commerce.productDescription(),
      })
      .expect(ok(201));
    const sections = res.body.version.modules.find(
      (m: any) => m.moduleId === modId,
    ).sections;
    return sections[sections.length - 1].sectionId.toString();
  }

  async function addBlog(
    section = sectionId,
    modId = moduleId,
  ): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${modId}/sections/${section}/items`,
      ),
    ).send({
      name: faker.commerce.productName(),
      description: faker.commerce.productDescription(),
      type: ItemType.BLOG,
      blogDetails: {
        content: 'Sample reading content',
        estimatedReadTimeInMinutes: 2,
        points: '5',
      },
    });
    if (res.status !== 201)
      throw new Error(`addBlog ${res.status}: ${JSON.stringify(res.body)}`);
    const items = res.body.itemsGroup.items;
    return items[items.length - 1]._id.toString();
  }

  async function enrollStudent(): Promise<{token: string; studentId: string}> {
    const studentId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Student',
      lastName: 'Account',
      roles: 'user',
    });
    const token = `student-token-${studentId}`;
    registerTestUser(token, studentId, 'user');
    await admin(
      request(app).post(
        `/users/${studentId}/enrollments/courses/${courseId}/versions/${versionId}`,
      ),
    )
      .send({role: 'STUDENT'})
      .expect(200);
    return {token, studentId};
  }

  const putModule = (
    value: boolean | null,
    token = 'test-token',
    id = moduleId,
  ) =>
    request(app)
      .put(`/courses/versions/${versionId}/modules/${id}/strict-mode`)
      .set('Authorization', `Bearer ${token}`)
      .send({strictModeEnabled: value});

  const putSection = (
    value: boolean | null,
    token = 'test-token',
    id = sectionId,
    modId = moduleId,
  ) =>
    request(app)
      .put(
        `/courses/versions/${versionId}/modules/${modId}/sections/${id}/strict-mode`,
      )
      .set('Authorization', `Bearer ${token}`)
      .send({strictModeEnabled: value});

  const putItem = (
    itemId: string,
    value: boolean | null,
    token = 'test-token',
  ) =>
    request(app)
      .put(`/courses/versions/${versionId}/items/${itemId}/strict-mode`)
      .set('Authorization', `Bearer ${token}`)
      .send({strictModeEnabled: value});

  const readLesson = (
    itemId: string,
    token: string,
    study = false,
    section = sectionId,
    modId = moduleId,
  ) =>
    request(app)
      .get(
        `/courses/${courseId}/versions/${versionId}/modules/${modId}/sections/${section}/item/${itemId}${study ? '?mode=study' : ''}`,
      )
      .set('Authorization', `Bearer ${token}`);

  async function completeBlog(
    itemId: string,
    token: string,
    section = sectionId,
    modId = moduleId,
  ) {
    const startRes = await request(app)
      .post(`/users/progress/courses/${courseId}/versions/${versionId}/start`)
      .set('Authorization', `Bearer ${token}`)
      .send({itemId, moduleId: modId, sectionId: section})
      .expect(ok(200));
    await request(app)
      .post(`/users/progress/courses/${courseId}/versions/${versionId}/stop`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        watchItemId: startRes.body.watchItemId,
        itemId,
        moduleId: modId,
        sectionId: section,
      })
      .expect(ok(200));
  }

  async function getProgressPct(token: string) {
    const res = await request(app)
      .get(
        `/users/progress/courses/${courseId}/versions/${versionId}/percentage`,
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(ok(200));
    return res.body;
  }

  async function readStructure() {
    const body = (
      await admin(request(app).get(`/courses/versions/${versionId}`)).expect(
        200,
      )
    ).body;
    const version = body.modules ? body : body.version;
    const module = version.modules.find((m: any) => m.moduleId === moduleId);
    const section = module.sections.find((s: any) => s.sectionId === sectionId);
    const listed = (
      await admin(
        request(app).get(
          `/courses/versions/${versionId}/modules/${moduleId}/sections/${sectionId}/items`,
        ),
      ).expect(200)
    ).body;
    const items = Array.isArray(listed) ? listed : listed.items;
    return {version, module, section, items};
  }

  describe('teacher endpoints and permissions', () => {
    it('sets and clears strictModeEnabled on module, section and item, updating totalItems', async () => {
      await seedCourse();
      const item1 = await addBlog();
      const item2 = await addBlog();

      // Default: both items included in strict mode
      let s = await readStructure();
      expect(s.version.totalItems).toBe(2);
      expect(s.module.strictModeEnabled ?? null).toBeNull();
      expect(s.section.strictModeEnabled ?? null).toBeNull();
      expect(
        s.items.find((i: any) => i._id === item1).strictModeEnabled ?? null,
      ).toBeNull();

      // Remove module -> totalItems = 0
      await putModule(false).expect(200);
      s = await readStructure();
      expect(s.module.strictModeEnabled).toBe(false);
      expect(s.version.totalItems).toBe(0);

      // Section overrides back on -> totalItems = 2
      await putSection(true).expect(200);
      s = await readStructure();
      expect(s.section.strictModeEnabled).toBe(true);
      expect(s.version.totalItems).toBe(2);

      // Item 1 overrides off -> totalItems = 1
      const itemRes = await putItem(item1, false).expect(200);
      expect(itemRes.body).toEqual({itemId: item1, strictModeEnabled: false});
      s = await readStructure();
      expect(s.items.find((i: any) => i._id === item1).strictModeEnabled).toBe(
        false,
      );
      expect(
        s.items.find((i: any) => i._id === item2).strictModeEnabled ?? null,
      ).toBeNull();
      expect(s.version.totalItems).toBe(1);

      // Clearing all back to inherit restores totalItems = 2
      await putModule(null).expect(200);
      await putSection(null).expect(200);
      await putItem(item1, null).expect(200);

      s = await readStructure();
      expect(s.version.totalItems).toBe(2);
      expect(s.module.strictModeEnabled ?? null).toBeNull();
      expect(s.section.strictModeEnabled ?? null).toBeNull();
      expect(
        s.items.find((i: any) => i._id === item1).strictModeEnabled ?? null,
      ).toBeNull();
    }, 90000);

    it('rejects students with 403', async () => {
      await seedCourse();
      const itemId = await addBlog();
      const {token} = await enrollStudent();

      await putModule(false, token).expect(403);
      await putSection(false, token).expect(403);
      await putItem(itemId, false, token).expect(403);
    }, 90000);
  });

  describe('at least one mode (NO_MODE_AVAILABLE)', () => {
    const putStudy = (path: string, value: boolean | null) =>
      admin(request(app).put(`/courses/versions/${versionId}/${path}`)).send({
        studyModeEnabled: value,
      });

    it('refuses turning strict mode off on an item whose study mode is disallowed, and changes nothing', async () => {
      await seedCourse();
      const item = await addBlog();
      await addBlog();
      await putStudy(`items/${item}/study-mode`, false).expect(200);

      const res = await putItem(item, false);
      expect(res.status).toBe(409);
      expect(res.body.name).toBe('NO_MODE_AVAILABLE');
      expect(res.body.details.nodes).toEqual([
        {level: 'item', id: item, name: expect.any(String)},
      ]);
      expect(res.body.details.nodes[0].name).not.toBe('');

      const s = await readStructure();
      expect(
        s.items.find((i: any) => i._id === item).strictModeEnabled ?? null,
      ).toBeNull();
      expect(s.version.totalItems).toBe(2);
    }, 90000);

    it('refuses an inherited conflict on the module, naming the item, and leaves the module unchanged', async () => {
      await seedCourse();
      const item = await addBlog();
      await putStudy(`items/${item}/study-mode`, false).expect(200);

      const res = await putModule(false);
      expect(res.status).toBe(409);
      expect(res.body.details.nodes).toEqual([
        {level: 'item', id: item, name: expect.any(String)},
      ]);
      const s = await readStructure();
      expect(s.module.strictModeEnabled ?? null).toBeNull();
      expect(s.version.totalItems).toBe(1);

      // The same refusal on the section.
      expect((await putSection(false)).status).toBe(409);
      expect(
        (await readStructure()).section.strictModeEnabled ?? null,
      ).toBeNull();
    }, 90000);

    it('refuses turning study mode off where strict mode is already off', async () => {
      await seedCourse();
      const item = await addBlog();
      await putModule(false).expect(200);

      const res = await putStudy(`modules/${moduleId}/study-mode`, false);
      expect(res.status).toBe(409);
      expect(res.body.details.nodes).toEqual(
        expect.arrayContaining([
          {level: 'module', id: moduleId, name: expect.any(String)},
          {level: 'section', id: sectionId, name: expect.any(String)},
          {level: 'item', id: item, name: expect.any(String)},
        ]),
      );
      expect(
        (await readStructure()).module.studyModeEnabled ?? null,
      ).toBeNull();
      expect(
        (
          await putStudy(
            `modules/${moduleId}/sections/${sectionId}/study-mode`,
            false,
          )
        ).status,
      ).toBe(409);
      expect((await putStudy(`items/${item}/study-mode`, false)).status).toBe(
        409,
      );
      // An override that keeps a mode is still allowed.
      await putItem(item, true).expect(200);
      await putStudy(`items/${item}/study-mode`, false).expect(200);
    }, 90000);
  });

  describe('strict progress exclusion and linear progression', () => {
    it('excludes removed items from strict progress and skips them in linear progression to reach 100%', async () => {
      await seedCourse();
      const item1 = await addBlog();
      const optionalKnowledgeItem = await addBlog();
      const item3 = await addBlog();

      // Remove middle item from strict mode
      await putItem(optionalKnowledgeItem, false).expect(200);

      const {token, studentId} = await enrollStudent();

      // Initial progress: totalItems should be 2 (item1 and item3)
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 0,
        percentCompleted: 0,
        completed: false,
      });

      // Student can explore optionalKnowledgeItem freely even in linear mode without moving currentItem
      const exploreRes = await readLesson(optionalKnowledgeItem, token).expect(
        201,
      );
      expect(exploreRes.body.item.strictMode).toEqual({
        enabled: false,
        source: 'item',
      });
      expect(exploreRes.body.item.isAlreadyWatched).toBe(true);
      const progressBefore = await progressRepo.findProgress(
        studentId,
        courseId,
        versionId,
      );
      expect(progressBefore?.currentItem?.toString()).toBe(item1);

      // Complete item1 -> skips optionalKnowledgeItem and advances directly to item3 (50%)
      await readLesson(item1, token).expect(201);
      await completeBlog(item1, token);

      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 1,
        percentCompleted: 50,
        completed: false,
      });
      const progressMid = await progressRepo.findProgress(
        studentId,
        courseId,
        versionId,
      );
      expect(progressMid?.currentItem?.toString()).toBe(item3);

      // Complete item3 -> course reaches 100% and completed: true
      await readLesson(item3, token).expect(201);
      await completeBlog(item3, token);

      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 2,
        percentCompleted: 100,
        completed: true,
      });

      // Direct /start + /stop on removed item still leaves strict progress at 2/2 (100%)
      await completeBlog(optionalKnowledgeItem, token);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 2,
        percentCompleted: 100,
        completed: true,
      });
    }, 90000);

    it('recomputes existing student strict progress when instructor removes a completed item from strict mode', async () => {
      await seedCourse();
      const item1 = await addBlog();
      const item2 = await addBlog();
      const {token} = await enrollStudent();

      await readLesson(item1, token).expect(201);
      await completeBlog(item1, token);

      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 1,
        percentCompleted: 50,
      });

      // Remove already-completed item1 from strict mode -> only item2 remains (0/1 = 0%)
      await putItem(item1, false).expect(200);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 1,
        completedItems: 0,
        percentCompleted: 0,
      });

      // Restore item1 back to strict mode -> 1/2 = 50% again
      await putItem(item1, null).expect(200);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 1,
        percentCompleted: 50,
      });
    }, 90000);
  });
});
