import {describe, it, expect} from 'vitest';
import {ObjectId} from 'mongodb';
import {ItemService} from '#courses/services/ItemService.js';

/**
 * Items in a section are ordered by their `order` field (a LexoRank string),
 * not by their position in the stored itemsGroup.items array.
 *
 * createItem used to compute the right `order` for a new item placed with
 * beforeItemId/afterItemId, then push the item to the END of the array, and
 * readAllItems returned the array as stored. So an item inserted before an
 * existing one was listed after it, until some later create or move re-sorted
 * the section.
 */

const VERSION_ID = new ObjectId().toString();
const MODULE_ID = new ObjectId().toString();
const SECTION_ID = new ObjectId().toString();
const GROUP_ID = new ObjectId().toString();
const COURSE_ID = new ObjectId().toString();

const ref = (name: string, order: string | undefined) => ({
  _id: new ObjectId().toString(),
  name,
  type: 'VIDEO',
  order,
});

// Real LexoRank values, as stored for a section of three items.
const part1 = ref('part 1', '0|i00003:');
const part2 = ref('part 2', '0|i00005:');
const reading = ref('reading', '0|i00007:');

const names = (items: {_id: unknown}[], all: {_id: string; name: string}[]) =>
  items.map(i => all.find(a => a._id === i._id.toString())?.name ?? 'new');

describe('ItemService — items follow their order field', () => {
  it('createItem stores an item inserted with beforeItemId in its real position', async () => {
    const service: any = Object.create(ItemService.prototype);
    let savedGroup: any;

    service._withTransaction = async (fn: any) => fn({});
    service.courseRepo = {getCourseVersionStatus: async () => 'active'};
    service._getVersionModuleSectionAndItemsGroup = async () => ({
      version: {courseId: COURSE_ID, _id: VERSION_ID, modules: []},
      module: {moduleId: MODULE_ID},
      section: {sectionId: SECTION_ID, itemsGroupId: GROUP_ID},
      itemsGroup: {
        _id: GROUP_ID,
        sectionId: SECTION_ID,
        items: [part1, part2, reading],
      },
    });
    service.itemRepo = {
      createItem: async () => ({_id: new ObjectId()}),
      updateItemsGroup: async (_id: string, group: any) => {
        savedGroup = group;
        return group;
      },
      calculateItemCountsForVersion: async () => ({
        totalItems: 4,
        itemCounts: {},
      }),
    };
    service.enrollmentRepo = {getByCourseVersion: async () => []};
    service.progressService = {
      updateEnrollmentProgressPercentBulk: async () => {},
    };
    service._updateHierarchyAndVersion = async () => ({});

    await service.createItem(VERSION_ID, MODULE_ID, SECTION_ID, {
      name: 'part 3',
      description: 'part 3',
      type: 'VIDEO',
      beforeItemId: reading._id,
      videoDetails: {
        URL: 'https://www.youtube.com/watch?v=shs0KM3wKv8',
        startTime: '00:03:00',
        endTime: '00:04:30',
        points: 10,
      },
    });

    expect(names(savedGroup.items, [part1, part2, reading])).toEqual([
      'part 1',
      'part 2',
      'new',
      'reading',
    ]);
  });

  function readService(role: 'STUDENT' | 'INSTRUCTOR', storedItems: any[]) {
    const service: any = Object.create(ItemService.prototype);
    service._getVersionModuleSectionAndItemsGroup = async () => ({
      itemsGroup: {_id: GROUP_ID, items: storedItems},
    });
    service.courseRepo = {
      readVersion: async () => ({courseId: COURSE_ID, modules: []}),
    };
    service.enrollmentRepo = {
      getUserEnrollmentsByCourseVersion: async () => ({role}),
    };
    // Student path with no progress yet and no shuffling.
    service.progressRepo = {getUserProgressByVersionId: async () => null};
    service.courseSettingService = {shouldRandomize: async () => false};
    return service;
  }

  // The array as stored when "part 3" was inserted before "reading" by the
  // old createItem: right order values, wrong array position.
  const part3 = ref('part 3', '0|i00006:');
  const storedOutOfOrder = [part1, part2, reading, part3];
  const all = [part1, part2, part3, reading];

  it.each(['STUDENT', 'INSTRUCTOR'] as const)(
    'readAllItems returns a section stored out of order sorted by order (%s)',
    async role => {
      const items = await readService(role, [...storedOutOfOrder]).readAllItems(
        VERSION_ID,
        MODULE_ID,
        SECTION_ID,
        'user-1',
      );
      expect(names(items, all)).toEqual([
        'part 1',
        'part 2',
        'part 3',
        'reading',
      ]);
    },
  );

  it('readAllItems does not crash on a legacy item with no order', async () => {
    const legacy = ref('legacy', undefined);
    const items = await readService('INSTRUCTOR', [
      part2,
      legacy,
      part1,
    ]).readAllItems(VERSION_ID, MODULE_ID, SECTION_ID, 'user-1');
    expect(names(items, [part1, part2, legacy])).toEqual([
      'legacy',
      'part 1',
      'part 2',
    ]);
  });
});
