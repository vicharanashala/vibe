import {describe, it, expect, beforeAll} from 'vitest';
import {ObjectId} from 'mongodb';
import {Container} from 'inversify';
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
import {USERS_TYPES} from '#users/types.js';
import {COURSES_TYPES} from '#courses/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {ProgressRepository} from '#root/shared/database/providers/mongo/repositories/ProgressRepository.js';
import {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import type {CourseMode} from '#root/shared/interfaces/models.js';

/**
 * Strict counting with a course mode (spec backend/strict-mode "Strict totals
 * and completion count only strict lessons"), against the in-memory replica
 * set from test/globalSetup.ts. Fixture: one module, one section, four
 * articles; article 2 is study-only (strict off), all four completed.
 */
describe(
  'Strict counts and completed items honour the course mode -- real MongoDB',
  {timeout: 60000},
  () => {
    let db: MongoDatabase;
    let progressRepo: ProgressRepository;
    let itemRepo: IItemRepository;

    beforeAll(async () => {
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
      db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
      await db.connect();
      progressRepo = container.get<ProgressRepository>(
        USERS_TYPES.ProgressRepo,
      );
      itemRepo = container.get<IItemRepository>(COURSES_TYPES.ItemRepo);
    });

    async function seed(courseMode?: CourseMode) {
      const courseId = new ObjectId();
      const versionId = new ObjectId();
      const userId = new ObjectId();
      const groupId = new ObjectId();
      const items = [0, 1, 2, 3].map(() => new ObjectId());
      const blogs = await db.getCollection('blogs');
      await blogs.insertMany(
        items.map(_id => ({_id, name: 'Article', type: 'BLOG'})) as any[],
      );
      const groups = await db.getCollection('itemsGroup');
      await groups.insertOne({
        _id: groupId,
        items: items.map((_id, i) => ({
          _id,
          type: 'BLOG',
          order: String.fromCharCode(97 + i),
          isHidden: false,
          ...(i === 1
            ? {studyModeEnabled: true, strictModeEnabled: false}
            : {}),
        })),
      } as any);
      const versions = await db.getCollection('newCourseVersion');
      await versions.insertOne({
        _id: versionId,
        courseId,
        version: 'v1',
        description: '',
        ...(courseMode ? {courseMode} : {}),
        modules: [
          {
            moduleId: new ObjectId(),
            name: 'M',
            order: 'a',
            isHidden: false,
            sections: [
              {
                sectionId: new ObjectId(),
                name: 'S',
                order: 'a',
                isHidden: false,
                itemsGroupId: groupId,
              },
            ],
          },
        ],
      } as any);
      const watchTime = await db.getCollection('watchTime');
      await watchTime.insertMany(
        items.map(itemId => ({
          userId,
          courseId,
          courseVersionId: versionId,
          itemId,
          cohortId: null,
          startTime: new Date(Date.now() - 60000),
          endTime: new Date(),
        })) as any[],
      );
      return {
        courseId: courseId.toString(),
        versionId: versionId.toString(),
        userId: userId.toString(),
        items: items.map(i => i.toString()),
      };
    }

    async function counts(courseMode?: CourseMode) {
      const s = await seed(courseMode);
      const completed = await progressRepo.getCompletedItems(
        s.userId,
        s.courseId,
        s.versionId,
      );
      const {totalItems, itemCounts} =
        await itemRepo.calculateItemCountsForVersion(s.versionId);
      const total = await itemRepo.CalculateTotalItemsCount(
        s.courseId,
        s.versionId,
      );
      return {s, completed: completed.sort(), totalItems, itemCounts, total};
    }

    it('a both-modes course (and one saved without a course mode) leaves the study-only article out', async () => {
      for (const mode of [undefined, 'both'] as const) {
        const r = await counts(mode);
        expect(r.totalItems).toBe(3);
        expect(r.total).toBe(3);
        expect(r.itemCounts.BLOG).toBe(3);
        expect(r.completed).toEqual(
          [r.s.items[0], r.s.items[2], r.s.items[3]].sort(),
        );
      }
    });

    it('a strict-only course counts every article, the study-only one included', async () => {
      const r = await counts('strict');
      expect(r.totalItems).toBe(4);
      expect(r.total).toBe(4);
      expect(r.completed).toEqual([...r.s.items].sort());
    });

    it('a study-only course has a strict total of 0 and no strict completions', async () => {
      const r = await counts('study');
      expect(r.totalItems).toBe(0);
      expect(r.total).toBe(0);
      expect(r.completed).toEqual([]);
    });
  },
);
