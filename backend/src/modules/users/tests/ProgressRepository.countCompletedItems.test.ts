import {describe, it, expect, beforeAll, afterAll} from 'vitest';
import {ObjectId} from 'mongodb';
import {MongoDatabase} from '#shared/database/providers/mongo/MongoDatabase.js';
import {ProgressRepository} from '#shared/database/providers/mongo/repositories/ProgressRepository.js';

describe('ProgressRepository.countCompletedItemsByStudent', () => {
  let db: MongoDatabase;
  let repo: ProgressRepository;

  const courseId = new ObjectId();
  const versionId = new ObjectId();
  const cohort = new ObjectId();
  const [plain, both, idle] = [new ObjectId(), new ObjectId(), new ObjectId()];
  const [a, b, hidden, deleted, optional] = Array.from(
    {length: 5},
    () => new ObjectId(),
  );
  const done = new Date();

  const watch = (userId: ObjectId, itemId: ObjectId, extra: object = {}) => ({
    userId,
    itemId,
    courseId,
    courseVersionId: versionId,
    startTime: done,
    endTime: done,
    ...extra,
  });

  beforeAll(async () => {
    db = new MongoDatabase(process.env.DB_URL, 'count_completed_items_test');
    await db.connect();
    repo = new ProgressRepository(db);

    const groupId = new ObjectId();
    await (
      await db.getCollection<any>('itemsGroup')
    ).insertOne({
      _id: groupId,
      items: [
        {_id: a},
        {_id: b},
        {_id: hidden, isHidden: true},
        {_id: deleted, isDeleted: true},
        {_id: optional, strictModeEnabled: false},
      ],
    });
    await (
      await db.getCollection<any>('newCourseVersion')
    ).insertOne({
      _id: versionId,
      courseId,
      modules: [{sections: [{itemsGroupId: groupId}]}],
    });
    await (
      await db.getCollection<any>('watchTime')
    ).insertMany([
      watch(plain, a),
      watch(plain, a), // watched twice
      watch(plain, b, {endTime: null}), // not finished
      watch(plain, hidden),
      watch(plain, deleted),
      watch(plain, optional),
      watch(both, a, {cohortId: null}),
      watch(both, a, {cohortId: cohort}),
      watch(both, a, {cohortId: cohort.toString()}),
      watch(both, b, {cohortId: cohort.toString()}),
      watch(idle, a, {isDeleted: true}),
      watch(idle, b, {courseVersionId: new ObjectId()}),
    ]);
  });

  afterAll(async () => {
    await db.disconnect();
  });

  it.each([
    ['without a cohort', plain, undefined, 1],
    ['without a cohort, also in one', both, undefined, 1],
    ['in a cohort saved as text and as an id', both, cohort, 2],
    ['in a cohort they have no records for', plain, cohort, 0],
    ['with nothing completed', idle, undefined, 0],
  ])(
    'matches getCompletedItems for a student %s',
    async (_name, userId, cohortId, expected) => {
      const countFor = await repo.countCompletedItemsByStudent(
        courseId.toString(),
        versionId.toString(),
      );
      const completed = await repo.getCompletedItems(
        userId.toString(),
        courseId.toString(),
        versionId.toString(),
        cohortId?.toString(),
      );

      expect(completed).toHaveLength(expected);
      expect(countFor(userId.toString(), cohortId?.toString())).toBe(expected);
    },
  );
});
