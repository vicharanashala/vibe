import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

/**
 * Failing a quiz sends the student back to the video before it. With no video
 * before the quiz it used to send them to the previous lesson instead, which
 * is already completed and can't be finished again: the quiz stayed locked and
 * they were stuck. They now stay on the quiz and can retry it.
 *
 * Collaborators are stubbed the same way as
 * ProgressService.quizFailRewatch.test.ts.
 */

const QUIZ_ID = 'quiz-1';
const QUIZ_MODULE = 'module-2';
const QUIZ_SECTION = 'section-2';
const VIDEO = {moduleId: 'module-1', sectionId: 'section-1', itemId: 'video-1'};
const READING = {
  moduleId: 'module-1',
  sectionId: 'section-1',
  itemId: 'reading-1',
};

function makeService(video: typeof VIDEO | null, currentItem = QUIZ_ID) {
  const service: any = Object.create(ProgressService.prototype);
  service._withTransaction = async (fn: any) => fn({} as any);
  service.courseRepo = {
    readVersion: async () => ({_id: 'version-1', modules: []}),
  };
  service.progressRepository = {
    findProgress: async () => ({
      completed: false,
      currentModule: currentItem === QUIZ_ID ? QUIZ_MODULE : READING.moduleId,
      currentSection:
        currentItem === QUIZ_ID ? QUIZ_SECTION : READING.sectionId,
      currentItem,
    }),
    isItemCompleted: async () => false,
    updateProgress: vi.fn(),
    stopItemTracking: vi.fn(),
  };
  service.getPreviousVideoItem = async () => video;
  service.getPreviousItemInSequence = async () => READING;
  return service;
}

async function fail(service: any) {
  await service.handleQuizeProgressAfterSubmission(
    'user-1',
    QUIZ_ID,
    'course-1',
    'version-1',
    false,
    'watchtime-1',
    undefined,
    QUIZ_MODULE,
    QUIZ_SECTION,
  );
  expect(service.progressRepository.stopItemTracking).not.toHaveBeenCalled();
  return service.progressRepository.updateProgress.mock.calls.at(-1)?.[3];
}

const ON_THE_QUIZ = {
  currentModule: QUIZ_MODULE,
  currentSection: QUIZ_SECTION,
  currentItem: QUIZ_ID,
};

describe('ProgressService — failing a quiz with no video before it', () => {
  it('keeps the student on the quiz', async () => {
    expect(await fail(makeService(null))).toEqual(ON_THE_QUIZ);
  });

  it('puts a student already sent back to the lesson before on the quiz', async () => {
    expect(await fail(makeService(null, READING.itemId))).toEqual(ON_THE_QUIZ);
  });

  it('still sends them back to the video when there is one', async () => {
    expect(await fail(makeService(VIDEO))).toEqual({
      currentModule: VIDEO.moduleId,
      currentSection: VIDEO.sectionId,
      currentItem: VIDEO.itemId,
    });
  });
});
