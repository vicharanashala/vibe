import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * In a course without linear progression, finishing the last item checks
 * that every item is complete. That check counted hidden and deleted items,
 * which students can't see or complete, so the course could never be
 * finished: the student was sent back to the last item over and over.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.stopItemStaleWatchSession.test.ts. The course is one
 * section of items A, B, C in that order; B is hidden.
 */

const USER_ID = 'user-1';
const COURSE_ID = 'course-1';
const VERSION_ID = 'version-1';
const MODULE_ID = 'module-1';
const SECTION_ID = 'section-1';
const ALL_ITEMS = ['A', 'B', 'C'];
const VISIBLE = ['A', 'C'];

function at(itemId: string) {
  return {moduleId: MODULE_ID, sectionId: SECTION_ID, itemId, completed: false};
}

function makeService({completed}: {completed: string[]}) {
  const service: any = Object.create(ProgressService.prototype);
  service.contentLockService = {assertOpenForUser: async () => {}};
  service._withTransaction = async (fn: any) => fn({} as any);
  service.courseRepo = {
    readVersion: async () => ({
      _id: VERSION_ID,
      courseId: COURSE_ID,
      modules: [],
    }),
    getCourseVersionStatus: async () => 'active',
  };
  service.itemRepo = {
    readItemById: async (id: string) => ({_id: id, type: 'VIDEO'}),
  };
  service.getCourseSettingService = () => ({
    isLinearProgressionEnabled: async () => false,
  });
  service.validateProgressPositionOrPreviousCompleted = async () => undefined;
  service.validateItemStopEligibility = async () => undefined;
  service.progressRepository = {
    findProgress: async () => ({completed: false, currentItem: 'C'}),
    isItemCompleted: async () => false,
    stopItemTrackingForItem: async () => ({_id: 'watchtime-1'}),
    // Like the real query, completed items never include hidden ones.
    getCompletedItems: async () => completed,
    getHiddenOrDeletedItems: async () => [{itemId: 'B'}],
    updateProgress: vi.fn().mockResolvedValue({completed: false}),
  };
  service.enrollmentRepo = {
    findEnrollment: async () => ({_id: 'enrollment-1'}),
    updateProgressPercentById: vi.fn(),
  };
  // The full list includes the hidden item; sequencing skips it.
  service.getAllItemIds = async () => ALL_ITEMS;
  service.firstStrictItem = async (_sections: unknown, skip: Set<string>) => {
    const first = VISIBLE.find(id => !skip.has(id));
    return first ? at(first) : null;
  };
  service.getNextItemInSequence = async (
    _version: unknown,
    _m: string,
    _s: string,
    itemId: string,
  ) => {
    const next = VISIBLE[VISIBLE.indexOf(itemId) + 1];
    return next ? at(next) : null;
  };
  service.recalculateStudentProgress = async () => undefined;
  service.triggerFollowUpInvite = async () => undefined;
  return service;
}

function stop(service: any, itemId: string) {
  return service.stopItem(
    USER_ID,
    COURSE_ID,
    VERSION_ID,
    itemId,
    SECTION_ID,
    MODULE_ID,
    'watchtime-1',
  );
}

function savedProgress(service: any) {
  expect(service.progressRepository.updateProgress).toHaveBeenCalledTimes(1);
  return service.progressRepository.updateProgress.mock.calls[0][3];
}

describe('ProgressService.stopItem — hidden items in a non-linear course', () => {
  it('completes the course when every visible item is done', async () => {
    const service = makeService({completed: ['A']});

    await stop(service, 'C');

    expect(savedProgress(service)).toMatchObject({completed: true});
  });

  it('still sends the student to a visible item they have not done', async () => {
    const service = makeService({completed: []});

    await stop(service, 'C');

    expect(savedProgress(service)).toMatchObject({
      completed: false,
      currentItem: 'A',
    });
  });
});
