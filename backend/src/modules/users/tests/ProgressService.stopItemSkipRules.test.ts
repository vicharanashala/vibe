import {describe, it, expect, vi} from 'vitest';
import {BadRequestError, ForbiddenError} from 'routing-controllers';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * A lesson stopped with `isSkipped: true` is accepted only when the server's
 * own records allow it: a quiz whose latest attempt was recorded as skipped,
 * or an item marked optional. A quiz with no attempts left is handled as an
 * ordinary stop, so it still needs a submission.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.stopItemStaleWatchSession.test.ts.
 */

const USER_ID = 'user-1';
const COURSE_ID = 'course-1';
const VERSION_ID = 'version-1';
const ITEM_ID = 'item-1';
const MODULE_ID = 'module-1';
const SECTION_ID = 'section-1';
const WATCH_ITEM_ID = 'watchtime-1';
const ATTEMPT_ID = 'attempt-1';

function makeService({
  type = 'VIDEO',
  isOptional = false,
  metrics = null,
  currentItem = ITEM_ID,
  submission = {gradingResult: {gradingStatus: 'PASSED'}},
}: {
  type?: string;
  isOptional?: boolean;
  metrics?: unknown;
  currentItem?: string;
  submission?: unknown;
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
    readItemById: async () => ({_id: ITEM_ID, type, isOptional, details: {}}),
  };
  service.getCourseSettingService = () => ({
    isLinearProgressionEnabled: async () => true,
  });
  service.submissionRepository = {
    // The real lookup needs an attempt id, so the stub does too.
    get: vi.fn(async (_quizId: string, _userId: string, attemptId: string) =>
      attemptId.toString() ? submission : null,
    ),
  };
  service.userQuizMetricsRepository = {get: vi.fn(async () => metrics)};
  service.progressRepository = {
    findProgress: async () => ({
      completed: false,
      currentModule: MODULE_ID,
      currentSection: SECTION_ID,
      currentItem,
    }),
    isItemCompleted: async () => false,
    stopItemTrackingForItem: vi.fn().mockResolvedValue({_id: WATCH_ITEM_ID}),
    getCompletedItems: async () => [],
    getHiddenOrDeletedItems: async () => [],
    updateProgress: vi.fn().mockResolvedValue({completed: false}),
  };
  service.enrollmentRepo = {
    findEnrollment: async () => ({_id: 'enrollment-1'}),
    updateProgressPercentById: vi.fn(),
  };
  service.assertItemInCourseVersion = async () => undefined;
  service.validateItemStopEligibility = async () => undefined;
  service.getPreviousItemInSequence = async () => ({
    moduleId: MODULE_ID,
    sectionId: SECTION_ID,
    itemId: 'item-0',
  });
  service.getNextItemInSequence = async () => ({
    moduleId: MODULE_ID,
    sectionId: SECTION_ID,
    itemId: 'item-2',
  });
  service.getAllItemIds = async () => ['item-0', ITEM_ID, 'item-2'];
  service.computeCourseProgressPercent = vi.fn(async () => ({
    percentCompleted: 0,
    completedCourseItemsCount: 0,
  }));
  return service;
}

const stop = (service: any, isSkipped = true, attemptId?: string) =>
  service.stopItem(
    USER_ID,
    COURSE_ID,
    VERSION_ID,
    ITEM_ID,
    SECTION_ID,
    MODULE_ID,
    WATCH_ITEM_ID,
    attemptId,
    isSkipped,
  );

async function expectMovedOn(service: any, result: Promise<void>) {
  await expect(result).resolves.toBeUndefined();
  const {updateProgress} = service.progressRepository;
  expect(updateProgress).toHaveBeenCalledOnce();
  expect(updateProgress.mock.calls[0]).toContainEqual(
    expect.objectContaining({currentItem: 'item-2'}),
  );
}

async function expectRefused(service: any, result: Promise<void>, error: any) {
  await expect(result).rejects.toBeInstanceOf(error);
  expect(service.progressRepository.updateProgress).not.toHaveBeenCalled();
}

describe('ProgressService.stopItem skip rules', () => {
  it.each(['VIDEO', 'BLOG', 'PROJECT'])(
    'refuses to skip a required %s',
    async type => {
      const service = makeService({type});
      await expectRefused(service, stop(service), BadRequestError);
    },
  );

  it.each([
    ['with no attempts yet', null],
    [
      'with an attempt in progress',
      {
        latestAttemptStatus: 'ATTEMPTED',
        latestAttemptId: ATTEMPT_ID,
        remainingAttempts: 2,
      },
    ],
    [
      'with unlimited attempts and no recorded skip',
      {
        latestAttemptStatus: 'SUBMITTED',
        latestAttemptId: ATTEMPT_ID,
        remainingAttempts: -1,
      },
    ],
    [
      'when the recorded skip is for another attempt',
      {
        latestAttemptStatus: 'SKIPPED',
        latestAttemptId: 'attempt-2',
        remainingAttempts: -1,
      },
    ],
  ])('refuses to skip a quiz %s', async (_label, metrics) => {
    const service = makeService({type: 'QUIZ', metrics});
    await expectRefused(
      service,
      stop(service, true, ATTEMPT_ID),
      BadRequestError,
    );
  });

  it('moves on from a quiz the server recorded as skipped', async () => {
    const service = makeService({
      type: 'QUIZ',
      metrics: {
        latestAttemptStatus: 'SKIPPED',
        latestAttemptId: ATTEMPT_ID,
        remainingAttempts: -1,
      },
    });
    await expectMovedOn(service, stop(service, true, ATTEMPT_ID));
  });

  it.each([
    ['FAILED', undefined],
    ['PASSED', ITEM_ID],
  ])(
    'moves on from a %s quiz with no attempts left, counting it only if passed',
    async (gradingStatus, countedItem) => {
      const service = makeService({
        type: 'QUIZ',
        metrics: {
          latestAttemptStatus: 'SUBMITTED',
          latestAttemptId: ATTEMPT_ID,
          remainingAttempts: 0,
        },
        submission: {gradingResult: {gradingStatus}},
      });
      await expectMovedOn(service, stop(service));
      expect(service.computeCourseProgressPercent.mock.calls[0][4]).toBe(
        countedItem,
      );
      // No attempt id was sent, so the server used its own latest attempt.
      expect(service.submissionRepository.get.mock.calls[0][2]).toBe(
        ATTEMPT_ID,
      );
    },
  );

  it('refuses to skip a final attempt that was never submitted', async () => {
    const service = makeService({
      type: 'QUIZ',
      metrics: {
        latestAttemptStatus: 'ATTEMPTED',
        latestAttemptId: ATTEMPT_ID,
        remainingAttempts: 0,
      },
      submission: null,
    });
    await expectRefused(
      service,
      stop(service, true, ATTEMPT_ID),
      BadRequestError,
    );
  });

  it.each(['VIDEO', 'QUIZ'])('moves on from an optional %s', async type => {
    const service = makeService({type, isOptional: true});
    await expectMovedOn(service, stop(service));
  });

  it.each(['VIDEO', 'QUIZ'])(
    'refuses to skip an optional %s out of sequence',
    async type => {
      const service = makeService({
        type,
        isOptional: true,
        currentItem: 'item-far-back',
      });
      await expectRefused(service, stop(service), ForbiddenError);
    },
  );

  it.each(['VIDEO', 'QUIZ'])(
    'does not apply skip rules to an ordinary %s stop',
    async type => {
      const service = makeService({type});
      await expectMovedOn(service, stop(service, false, ATTEMPT_ID));
      expect(service.userQuizMetricsRepository.get).not.toHaveBeenCalled();
    },
  );
});
