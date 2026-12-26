import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * Passing a quiz completes it on submission, not in stopItem, and nothing
 * updated the saved course percentage there. A course ending in a quiz stayed
 * below 100% for good.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.quizFailRewatch.test.ts.
 */

const USER_ID = 'user-1';
const COURSE_ID = 'course-1';
const VERSION_ID = 'version-1';
const QUIZ_ID = 'quiz-1';

function makeService({
  items,
  completed,
  hidden = [],
}: {
  items: string[];
  completed: string[];
  hidden?: string[];
}) {
  const service: any = Object.create(ProgressService.prototype);
  service.resolveEnrollment = vi.fn().mockResolvedValue({_id: 'enrollment-1'});
  service.getAllItemIds = async () => items;
  service.progressRepository = {
    getCompletedItems: async () => completed,
    getHiddenOrDeletedItems: async () => hidden.map(itemId => ({itemId})),
  };
  service.enrollmentRepo = {updateProgressPercentById: vi.fn()};
  service.triggerFollowUpInvite = vi.fn();
  return service;
}

function refresh(service: any) {
  return service.refreshPercentAfterQuizPass(
    USER_ID,
    QUIZ_ID,
    COURSE_ID,
    VERSION_ID,
  );
}

function saved(service: any) {
  const [id, percent, count] =
    service.enrollmentRepo.updateProgressPercentById.mock.calls[0];
  return {id, percent, count};
}

/** `total` lessons, of which the quiz and `others` more are completed. */
function course(total: number, others: number) {
  const lessons = Array.from({length: total - 1}, (_, i) => `lesson-${i}`);
  return {
    items: [...lessons, QUIZ_ID],
    completed: [...lessons.slice(0, others), QUIZ_ID],
  };
}

describe('ProgressService.refreshPercentAfterQuizPass', () => {
  it('reaches 100% when the course ends in the quiz', async () => {
    const service = makeService(course(3, 2));

    await refresh(service);

    expect(saved(service)).toEqual({
      id: 'enrollment-1',
      percent: 100,
      count: 3,
    });
  });

  it('counts the quiz in the middle of a course', async () => {
    const service = makeService(course(4, 1));

    await refresh(service);

    expect(saved(service)).toMatchObject({percent: 50, count: 2});
  });

  it('leaves hidden items out', async () => {
    const service = makeService({
      items: ['lesson-0', 'hidden', QUIZ_ID],
      completed: ['lesson-0', QUIZ_ID],
      hidden: ['hidden'],
    });

    await refresh(service);

    expect(saved(service)).toMatchObject({percent: 100, count: 2});
  });

  it('offers the follow-up course when the quiz crosses the threshold', async () => {
    const service = makeService(course(100, 97));

    await refresh(service);

    expect(service.triggerFollowUpInvite).toHaveBeenCalledTimes(1);
  });

  it('does not offer it again to a student already past the threshold', async () => {
    const service = makeService(course(100, 98));

    await refresh(service);

    expect(service.triggerFollowUpInvite).not.toHaveBeenCalled();
  });

  it('does not fail the submission when the refresh fails', async () => {
    const service = makeService(course(3, 2));
    service.enrollmentRepo.updateProgressPercentById.mockRejectedValue(
      new Error('database unavailable'),
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(refresh(service)).resolves.toBeUndefined();

    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
