import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * Passing a quiz moves the student to the item after it. That also happened
 * when they retook, for practice, a quiz they had already passed, which sent
 * them back from wherever they had got to. A retake now leaves them there.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.quizFailRewatch.test.ts.
 */

const USER_ID = 'user-1';
const COURSE_ID = 'course-1';
const VERSION_ID = 'version-1';
const QUIZ_ID = 'quiz-1';
const AFTER_QUIZ_ID = 'after-quiz';
const LATER_ID = 'later-item';
const VIDEO_ID = 'video-1';
const MODULE_ID = 'module-1';
const SECTION_ID = 'section-1';
const WATCH_ID = 'watchtime-1';

function at(itemId: string) {
  return {moduleId: MODULE_ID, sectionId: SECTION_ID, itemId};
}

function makeService({
  currentItem,
  quizCompleted,
  courseCompleted = false,
}: {
  currentItem: string;
  quizCompleted: boolean;
  courseCompleted?: boolean;
}) {
  const service: any = Object.create(ProgressService.prototype);
  service._withTransaction = async (fn: any) => fn({} as any);
  service.courseRepo = {
    readVersion: async () => ({_id: VERSION_ID, modules: []}),
  };
  service.progressRepository = {
    findProgress: async () => ({
      completed: courseCompleted,
      currentModule: MODULE_ID,
      currentSection: SECTION_ID,
      currentItem,
    }),
    isItemCompleted: vi.fn().mockResolvedValue(quizCompleted),
    updateProgress: vi.fn(),
    findWatchTimeById: async () => ({_id: WATCH_ID, itemId: QUIZ_ID}),
    stopItemTracking: vi.fn(),
  };
  service.getNextItemInSequence = async () => at(AFTER_QUIZ_ID);
  service.getPreviousVideoItem = async () => at(VIDEO_ID);
  return service;
}

function submit(service: any, isPassed: boolean) {
  return service.handleQuizeProgressAfterSubmission(
    USER_ID,
    QUIZ_ID,
    COURSE_ID,
    VERSION_ID,
    isPassed,
    WATCH_ID,
    undefined,
    MODULE_ID,
    SECTION_ID,
  );
}

function movedTo(service: any) {
  return service.progressRepository.updateProgress.mock.calls[0]?.[3]
    .currentItem;
}

describe('ProgressService — retaking a passed quiz for practice', () => {
  it('leaves a student who is further on where they are', async () => {
    const service = makeService({currentItem: LATER_ID, quizCompleted: true});

    await submit(service, true);

    expect(service.progressRepository.updateProgress).not.toHaveBeenCalled();
    expect(service.progressRepository.stopItemTracking).not.toHaveBeenCalled();
  });

  it('leaves a student who finished the course alone', async () => {
    const service = makeService({
      currentItem: QUIZ_ID,
      quizCompleted: true,
      courseCompleted: true,
    });

    await submit(service, true);

    expect(service.progressRepository.updateProgress).not.toHaveBeenCalled();
  });

  it('moves on a student whose current item is the completed quiz', async () => {
    const service = makeService({currentItem: QUIZ_ID, quizCompleted: true});

    await submit(service, true);

    expect(movedTo(service)).toBe(AFTER_QUIZ_ID);
  });

  it('still moves on and completes the quiz on a first pass', async () => {
    const service = makeService({currentItem: LATER_ID, quizCompleted: false});

    await submit(service, true);

    expect(movedTo(service)).toBe(AFTER_QUIZ_ID);
    expect(service.progressRepository.stopItemTracking).toHaveBeenCalledTimes(
      1,
    );
  });

  it('still sends a first-time fail back to the video', async () => {
    const service = makeService({currentItem: QUIZ_ID, quizCompleted: false});

    await submit(service, false);

    expect(movedTo(service)).toBe(VIDEO_ID);
  });
});
