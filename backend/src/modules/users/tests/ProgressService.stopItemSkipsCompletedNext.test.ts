import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * When an instructor adds a lesson before items a student has already
 * finished, finishing the new lesson used to point the student at the next
 * item even though it was already completed. A completed item can't be
 * finished again, so the pointer never moved and the course never completed:
 * "Continue" kept sending the student back to the course page.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.stopItemStaleWatchSession.test.ts. The course is one
 * section of items A, B, C, D in that order.
 */

const USER_ID = 'user-1';
const COURSE_ID = 'course-1';
const VERSION_ID = 'version-1';
const MODULE_ID = 'module-1';
const SECTION_ID = 'section-1';
const ITEMS = ['A', 'B', 'C', 'D'];

function at(itemId: string) {
  return {moduleId: MODULE_ID, sectionId: SECTION_ID, itemId, completed: false};
}

function makeService({
  linear,
  completed,
}: {
  linear: boolean;
  completed: string[];
}) {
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
    isLinearProgressionEnabled: async () => linear,
  });
  service.validateProgressPositionOrPreviousCompleted = async () => undefined;
  service.validateItemStopEligibility = async () => undefined;
  service.progressRepository = {
    findProgress: async () => ({completed: false, currentItem: 'C'}),
    isItemCompleted: async () => false,
    stopItemTrackingForItem: async () => ({_id: 'watchtime-1'}),
    getCompletedItems: async () => completed,
    getHiddenOrDeletedItems: async () => [],
    updateProgress: vi.fn().mockResolvedValue({completed: false}),
  };
  service.enrollmentRepo = {
    findEnrollment: async () => ({_id: 'enrollment-1'}),
    updateProgressPercentById: vi.fn(),
  };
  service.getAllItemIds = async () => ITEMS;
  service.firstStrictItem = async (_sections: unknown, skip: Set<string>) => {
    const first = ITEMS.find(id => !skip.has(id));
    return first ? at(first) : null;
  };
  service.getNextItemInSequence = vi.fn(
    async (_version: unknown, _m: string, _s: string, itemId: string) => {
      const next = ITEMS[ITEMS.indexOf(itemId) + 1];
      return next ? at(next) : null;
    },
  );
  service.recalculateStudentProgress = async () => undefined;
  service.triggerFollowUpInvite = async () => undefined;
  return service;
}

function stop(service: any, itemId: string, nextItemId?: string) {
  return service.stopItem(
    USER_ID,
    COURSE_ID,
    VERSION_ID,
    itemId,
    SECTION_ID,
    MODULE_ID,
    'watchtime-1',
    undefined,
    undefined,
    undefined,
    nextItemId,
  );
}

function savedProgress(service: any) {
  expect(service.progressRepository.updateProgress).toHaveBeenCalledTimes(1);
  return service.progressRepository.updateProgress.mock.calls[0][3];
}

describe('ProgressService.stopItem — next item already completed', () => {
  it('moves on to the next item the student has not completed', async () => {
    const service = makeService({linear: true, completed: ['A', 'C']});

    await stop(service, 'B');

    expect(savedProgress(service)).toMatchObject({
      completed: false,
      currentItem: 'D',
    });
  });

  it('completes a linear course when everything after the item is done', async () => {
    const service = makeService({linear: true, completed: ['A', 'B', 'D']});

    await stop(service, 'C');

    expect(savedProgress(service)).toMatchObject({
      completed: true,
      currentItem: 'C',
    });
  });

  it('completes a non-linear course when every item is done', async () => {
    const service = makeService({linear: false, completed: ['A', 'B', 'D']});

    await stop(service, 'C');

    expect(savedProgress(service)).toMatchObject({completed: true});
  });

  it('sends a non-linear student back to an earlier item still to do', async () => {
    const service = makeService({linear: false, completed: ['B', 'D']});

    await stop(service, 'C');

    expect(savedProgress(service)).toMatchObject({
      completed: false,
      currentItem: 'A',
    });
  });

  it('still goes to the next item when it is not completed', async () => {
    const service = makeService({linear: true, completed: ['A']});

    await stop(service, 'B');

    expect(savedProgress(service)).toMatchObject({
      completed: false,
      currentItem: 'C',
    });
  });

  it('leaves a next item chosen by the client as given', async () => {
    const service = makeService({linear: true, completed: ['A', 'C']});

    await stop(service, 'B', 'C');

    expect(savedProgress(service)).toMatchObject({
      completed: false,
      currentItem: 'C',
    });
  });
});
