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
import {ObjectId} from 'mongodb';
import {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import {COURSES_TYPES} from '#courses/types.js';
import {reportNoModeNodes} from '../scripts/reportNoModeNodes.js';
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

/**
 * Course mode, the combined "Available in" endpoints and the
 * at-least-one-mode rule (specs backend/strict-mode and backend/study-mode),
 * on the same Firebase-free harness as StrictMode.test.ts.
 */
describe('Course modes and availability', () => {
  const App = Express();
  let app: any;
  let courseId: string;
  let versionId: string;
  let moduleId: string;
  let sectionId: string;
  let userRepo: UserRepository;
  let progressRepo: ProgressRepository;
  let db: MongoDatabase;
  let itemRepo: IItemRepository;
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
    db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
    itemRepo = container.get<IItemRepository>(COURSES_TYPES.ItemRepo);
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

  const putAvailability = (path: string, mode: string, token = 'test-token') =>
    request(app)
      .put(`/courses/versions/${versionId}/${path}/availability`)
      .set('Authorization', `Bearer ${token}`)
      .send({mode});
  const modulePath = () => `modules/${moduleId}`;
  const sectionPath = () => `modules/${moduleId}/sections/${sectionId}`;
  const itemPath = (itemId: string) => `items/${itemId}`;

  const putCourseMode = (courseMode: string, token = 'test-token') =>
    request(app)
      .put(`/courses/versions/${versionId}/mode`)
      .set('Authorization', `Bearer ${token}`)
      .send({courseMode});

  const own = (node: any) => ({
    study: node.studyModeEnabled ?? null,
    strict: node.strictModeEnabled ?? null,
  });

  /** Writes an item's own settings straight to the DB, as legacy data would be. */
  async function setStoredItem(itemId: string, fields: object) {
    const groups = await db.getCollection('itemsGroup');
    const set = Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [`items.$[i].${k}`, v]),
    );
    await groups.updateOne(
      {'items._id': {$in: [itemId, new ObjectId(itemId)]}} as any,
      {$set: set},
      {arrayFilters: [{'i._id': {$in: [itemId, new ObjectId(itemId)]}}]},
    );
  }

  // The archive endpoint also touches collections this harness doesn't set
  // up; the setters only read versionStatus.
  async function archiveVersion() {
    const versions = await db.getCollection('newCourseVersion');
    await versions.updateOne(
      {_id: new ObjectId(versionId)},
      {$set: {versionStatus: 'archived'}},
    );
  }

  async function auditActions(): Promise<string[]> {
    const audits = await db.getCollection('auditTrails');
    const rows = await audits
      .find({'context.courseVersionId': new ObjectId(versionId)} as any)
      .toArray();
    return rows.map((r: any) => r.action);
  }

  describe('availability endpoints', () => {
    it('maps each value onto both settings of a module, a section and an item', async () => {
      await seedCourse();
      const item = await addBlog();
      const expected = {
        both: {study: true, strict: true},
        study: {study: true, strict: false},
        strict: {study: false, strict: true},
        inherit: {study: null, strict: null},
      } as const;
      for (const [mode, value] of Object.entries(expected)) {
        await putAvailability(modulePath(), mode).expect(ok(200));
        expect(own((await readStructure()).module)).toEqual(value);
        await putAvailability(modulePath(), 'inherit').expect(ok(200));

        await putAvailability(sectionPath(), mode).expect(ok(200));
        expect(own((await readStructure()).section)).toEqual(value);
        await putAvailability(sectionPath(), 'inherit').expect(ok(200));

        const res = await putAvailability(itemPath(item), mode).expect(ok(200));
        expect(res.body).toEqual({
          itemId: item,
          studyModeEnabled: value.study,
          strictModeEnabled: value.strict,
        });
        const {items} = await readStructure();
        expect(own(items.find((i: any) => i._id === item))).toEqual(value);
      }
    }, 90000);

    it('inherit deletes both keys, so the item follows its section and module again', async () => {
      await seedCourse();
      const item = await addBlog();
      await putAvailability(itemPath(item), 'study').expect(ok(200));
      await putAvailability(itemPath(item), 'inherit').expect(ok(200));
      const groups = await db.getCollection('itemsGroup');
      const group = await groups.findOne({
        'items._id': {$in: [item, new ObjectId(item)]},
      } as any);
      const ref = group!.items.find((i: any) => i._id.toString() === item);
      expect(ref).not.toHaveProperty('studyModeEnabled');
      expect(ref).not.toHaveProperty('strictModeEnabled');

      await putAvailability(sectionPath(), 'study').expect(ok(200));
      const {token} = await enrollStudent();
      const res = await readLesson(item, token).expect(ok(201));
      expect(res.body.item.strictMode).toEqual({
        enabled: false,
        source: 'section',
      });
    }, 90000);

    it('a study-only video leaves strict totals and students’ strict progress, recomputed in one request', async () => {
      await seedCourse();
      const first = await addBlog();
      const second = await addBlog();
      const {token} = await enrollStudent();
      await readLesson(first, token).expect(ok(201));
      await completeBlog(first, token);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 1,
      });

      await putAvailability(itemPath(first), 'study').expect(ok(200));
      expect((await readStructure()).version.totalItems).toBe(1);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 1,
        completedItems: 0,
      });
      expect(second).toBeTruthy();
      // One audit entry for the one request, not one per setting.
      expect(
        (await auditActions()).filter(a => a.includes('ITEM_UPDATE')),
      ).toEqual(['ITEM_UPDATE_AVAILABILITY']);
    }, 90000);

    it('rejects none and other values with 400 and changes nothing', async () => {
      await seedCourse();
      const item = await addBlog();
      for (const path of [modulePath(), sectionPath(), itemPath(item)]) {
        await putAvailability(path, 'none').expect(400);
        await putAvailability(path, '').expect(400);
      }
      const s = await readStructure();
      expect(own(s.module)).toEqual({study: null, strict: null});
      expect(own(s.section)).toEqual({study: null, strict: null});
      expect(own(s.items[0])).toEqual({study: null, strict: null});
    }, 90000);

    it('rejects a student with 403', async () => {
      await seedCourse();
      const item = await addBlog();
      const {token} = await enrollStudent();
      for (const path of [modulePath(), sectionPath(), itemPath(item)]) {
        await putAvailability(path, 'study', token).expect(403);
      }
      expect(own((await readStructure()).items[0])).toEqual({
        study: null,
        strict: null,
      });
    }, 90000);

    it('rejects an archived version with 403', async () => {
      await seedCourse();
      const item = await addBlog();
      await archiveVersion();
      for (const path of [modulePath(), sectionPath(), itemPath(item)]) {
        await putAvailability(path, 'study').expect(403);
      }
    }, 90000);

    it('refuses with 409 a change that leaves a node in no mode, and the override that fixes it succeeds', async () => {
      await seedCourse();
      const video = await addBlog();
      await admin(
        request(app).put(
          `/courses/versions/${versionId}/items/${video}/study-mode`,
        ),
      )
        .send({studyModeEnabled: false})
        .expect(ok(200));

      const refused = await putAvailability(modulePath(), 'study');
      expect(refused.status).toBe(409);
      expect(refused.body.name).toBe('NO_MODE_AVAILABLE');
      expect(refused.body.details.nodes).toEqual([
        {level: 'item', id: video, name: expect.any(String)},
      ]);
      expect(own((await readStructure()).module)).toEqual({
        study: null,
        strict: null,
      });

      await putAvailability(itemPath(video), 'strict').expect(ok(200));
      await putAvailability(modulePath(), 'study').expect(ok(200));
    }, 90000);
  });

  describe('course mode endpoint', () => {
    it('a version saved without a course mode reads as both', async () => {
      await seedCourse();
      const versions = await db.getCollection('newCourseVersion');
      await versions.updateOne(
        {_id: new ObjectId(versionId)},
        {$unset: {courseMode: ''}},
      );
      expect((await readStructure()).version.courseMode).toBe('both');
    }, 90000);

    it('strict-only overrides a study-only item, recomputes progress, and back to both restores it', async () => {
      await seedCourse();
      const first = await addBlog();
      const studyOnly = await addBlog();
      await putAvailability(itemPath(studyOnly), 'study').expect(ok(200));
      const {token} = await enrollStudent();
      await readLesson(first, token).expect(ok(201));
      await completeBlog(first, token);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 1,
        completedItems: 1,
        percentCompleted: 100,
      });

      const res = await putCourseMode('strict').expect(ok(200));
      expect(res.body).toEqual({versionId, courseMode: 'strict'});
      let s = await readStructure();
      expect(s.version.courseMode).toBe('strict');
      expect(s.version.totalItems).toBe(2);
      // The item's own settings are kept.
      expect(own(s.items.find((i: any) => i._id === studyOnly))).toEqual({
        study: true,
        strict: false,
      });
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 2,
        completedItems: 1,
        percentCompleted: 50,
      });
      const read = await readLesson(studyOnly, token).expect(ok(201));
      expect(read.body.item.strictMode).toEqual({
        enabled: true,
        source: 'course',
      });
      expect(read.body.item.studyMode).toEqual({
        allowed: false,
        source: 'course',
      });

      await putCourseMode('both').expect(ok(200));
      s = await readStructure();
      expect(s.version.totalItems).toBe(1);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 1,
        completedItems: 1,
        percentCompleted: 100,
      });
      const back = await readLesson(studyOnly, token).expect(ok(201));
      expect(back.body.item.strictMode).toEqual({
        enabled: false,
        source: 'item',
      });
      expect(await auditActions()).toContain('COURSE_VERSION_UPDATE_MODE');
    }, 90000);

    it('a study-only course has a strict total of 0', async () => {
      await seedCourse();
      await addBlog();
      await addBlog();
      const {token} = await enrollStudent();
      await putCourseMode('study').expect(ok(200));
      expect((await readStructure()).version.totalItems).toBe(0);
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 0,
        completedItems: 0,
      });
    }, 90000);

    it('refuses with 409 going back to both when a legacy item has both settings off, and the course stays strict-only', async () => {
      await seedCourse();
      const legacy = await addBlog();
      await putCourseMode('strict').expect(ok(200));
      await setStoredItem(legacy, {
        studyModeEnabled: false,
        strictModeEnabled: false,
      });

      const res = await putCourseMode('both');
      expect(res.status).toBe(409);
      expect(res.body.name).toBe('NO_MODE_AVAILABLE');
      expect(res.body.details.nodes).toEqual([
        {level: 'item', id: legacy, name: expect.any(String)},
      ]);
      expect((await readStructure()).version.courseMode).toBe('strict');
    }, 90000);

    it('rejects a student, an archived version and an invalid value', async () => {
      await seedCourse();
      await addBlog();
      const {token} = await enrollStudent();
      await putCourseMode('strict', token).expect(403);
      await putCourseMode('neither').expect(400);
      await putCourseMode('').expect(400);
      expect((await readStructure()).version.courseMode).toBe('both');

      await archiveVersion();
      await putCourseMode('strict').expect(403);
    }, 90000);
  });

  describe('lessons outside strict mode stay open but untracked', () => {
    const pointer = async (studentId: string) =>
      (
        await progressRepo.findProgress(studentId, courseId, versionId)
      )?.currentItem?.toString();

    for (const courseMode of ['both', 'study'] as const) {
      it(`in a ${courseMode === 'both' ? 'both-modes' : 'study-only'} course: read, start and stop leave the pointer and counts alone`, async () => {
        await seedCourse();
        const first = await addBlog();
        const outside = await addBlog();
        const third = await addBlog();
        if (courseMode === 'both') {
          await putAvailability(itemPath(outside), 'study').expect(ok(200));
        } else {
          await putCourseMode('study').expect(ok(200));
        }
        const {token, studentId} = await enrollStudent();
        const startPointer = await pointer(studentId);
        const pctBefore = await getProgressPct(token);

        // Old clients read without asking for study mode: no linear gate.
        const target = courseMode === 'both' ? outside : third;
        const res = await readLesson(target, token).expect(ok(201));
        expect(res.body.item.isAlreadyWatched).toBe(true);
        expect(res.body.item.strictMode.enabled).toBe(false);
        await completeBlog(target, token);
        expect(await pointer(studentId)).toBe(startPointer);
        expect(await getProgressPct(token)).toEqual(pctBefore);

        if (courseMode === 'both') {
          // Linear sequencing skips the study-only lesson.
          await readLesson(first, token).expect(ok(201));
          await completeBlog(first, token);
          expect(await pointer(studentId)).toBe(third);
          await readLesson(third, token).expect(ok(201));
        } else {
          expect(pctBefore).toMatchObject({totalItems: 0, completedItems: 0});
        }
      }, 90000);
    }

    it('removing then restoring a completed lesson gives 4 of 9, then 5 of 10', async () => {
      await seedCourse();
      const items: string[] = [];
      for (let i = 0; i < 10; i++) items.push(await addBlog());
      const {token} = await enrollStudent();
      for (const item of items.slice(0, 5)) {
        await readLesson(item, token).expect(ok(201));
        await completeBlog(item, token);
      }
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 10,
        completedItems: 5,
      });

      await putAvailability(itemPath(items[2]), 'study').expect(ok(200));
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 9,
        completedItems: 4,
      });

      await putAvailability(itemPath(items[2]), 'inherit').expect(ok(200));
      expect(await getProgressPct(token)).toMatchObject({
        totalItems: 10,
        completedItems: 5,
      });
    }, 120000);
  });

  describe('legacy content without a mode', () => {
    it('is flagged for teachers, counts in no strict total and is refused in study mode', async () => {
      await seedCourse();
      const legacy = await addBlog();
      const fine = await addBlog();
      await setStoredItem(legacy, {
        studyModeEnabled: false,
        strictModeEnabled: false,
      });
      const s = await readStructure();
      expect(s.items.find((i: any) => i._id === legacy).noModeAvailable).toBe(
        true,
      );
      expect(s.items.find((i: any) => i._id === fine)).not.toHaveProperty(
        'noModeAvailable',
      );
      expect(s.module).not.toHaveProperty('noModeAvailable');
      expect(
        (await itemRepo.calculateItemCountsForVersion(versionId)).totalItems,
      ).toBe(1);

      const {token} = await enrollStudent();
      const res = await readLesson(legacy, token, true);
      expect(res.status).toBe(403);
      expect(res.body.name).toBe('STUDY_MODE_DISABLED');

      // Nothing is changed for the teacher: any mode change is refused,
      // naming the legacy item, until it is given a mode.
      const refused = await putAvailability(itemPath(fine), 'study');
      expect(refused.status).toBe(409);
      expect(refused.body.details.nodes).toEqual([
        {level: 'item', id: legacy, name: expect.any(String)},
      ]);
      await putAvailability(itemPath(legacy), 'strict').expect(ok(200));
      await putAvailability(itemPath(fine), 'study').expect(ok(200));
    }, 90000);

    it('reportNoModeNodes lists them per version and writes nothing (test DB only)', async () => {
      await seedCourse();
      const legacy = await addBlog();
      await addBlog();
      await setStoredItem(legacy, {
        studyModeEnabled: false,
        strictModeEnabled: false,
      });
      const versions = await db.getCollection('newCourseVersion');
      const groups = await db.getCollection('itemsGroup');
      const version = await versions.findOne({_id: new ObjectId(versionId)});
      const ownGroups = {
        _id: {
          $in: version!.modules.flatMap((m: any) =>
            m.sections.map((sec: any) => sec.itemsGroupId),
          ),
        },
      };
      const before = {version, groups: await groups.find(ownGroups).toArray()};

      const report = await reportNoModeNodes(db.database!, versionId);
      expect(report).toEqual([
        {
          courseId,
          versionId,
          version: expect.any(String),
          nodes: [{level: 'item', id: legacy, name: expect.any(String)}],
        },
      ]);
      // Every version: this one is listed, clean ones are not.
      const all = await reportNoModeNodes(db.database!);
      expect(all.map(r => r.versionId)).toContain(versionId);

      expect(await versions.findOne({_id: new ObjectId(versionId)})).toEqual(
        before.version,
      );
      expect(await groups.find(ownGroups).toArray()).toEqual(before.groups);
    }, 90000);

    it('flags a legacy module and section in the version structure', async () => {
      await seedCourse();
      await addBlog();
      const versions = await db.getCollection('newCourseVersion');
      await versions.updateOne({_id: new ObjectId(versionId)}, {
        $set: {
          'modules.0.studyModeEnabled': false,
          'modules.0.strictModeEnabled': false,
        },
      } as any);
      const s = await readStructure();
      expect(s.module.noModeAvailable).toBe(true);
      expect(s.section.noModeAvailable).toBe(true);
      expect(s.items[0].noModeAvailable).toBe(true);
    }, 90000);
  });
});
