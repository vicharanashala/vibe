import {describe, it, expect, vi} from 'vitest';
import {ObjectId} from 'mongodb';
import {ForbiddenError} from 'routing-controllers';
import {AttemptService} from '../services/AttemptService.js';
import {
  MIN_ATTEMPTS_BEFORE_SKIP,
  canSkipQuiz,
  countDistinctAttempts,
} from '../utils/functions/quizSkipRules.js';

/**
 * Quiz skips are allowed only when the quiz allows skipping and the learner
 * is on at least their MIN_ATTEMPTS_BEFORE_SKIP-th attempt. The server
 * enforces this on save and submit, and tells the client via `canSkip`.
 */

const USER_ID = '64b0000000000000000000a1';
const QUIZ_ID = '64b0000000000000000000a2';
const ATTEMPT_ID = '64b0000000000000000000a3';

const attemptsOf = (n: number) =>
  Array.from({length: n}, () => ({attemptId: new ObjectId()}));

function makeService({
  allowSkip,
  attemptCount,
  attempts,
}: {
  allowSkip: boolean;
  attemptCount?: number;
  attempts?: {attemptId: ObjectId}[];
}) {
  const quiz = {
    _id: new ObjectId(QUIZ_ID),
    details: {
      quizType: 'NO_DEADLINE',
      allowSkip,
      maxAttempts: -1,
      passThreshold: 1,
    },
  };
  const metrics = {
    _id: new ObjectId(),
    userId: new ObjectId(USER_ID),
    quizId: new ObjectId(QUIZ_ID),
    remainingAttempts: -1,
    skipCount: 0,
    attempts: attempts ?? attemptsOf(attemptCount ?? 0),
  };
  const deps = {
    quizRepository: {getById: vi.fn(async () => quiz)},
    attemptRepository: {
      countUserAttempts: vi.fn(async () => attemptCount),
      getById: vi.fn(async () => ({
        _id: new ObjectId(ATTEMPT_ID),
        userId: USER_ID,
        quizId: QUIZ_ID,
        questionDetails: [],
      })),
      create: vi.fn(async () => ATTEMPT_ID),
      update: vi.fn(async () => undefined),
    },
    submissionRepository: {
      get: vi.fn(async () => null),
      create: vi.fn(async () => '64b0000000000000000000a4'),
    },
    userQuizMetricsRepository: {
      get: vi.fn(async () => ({...metrics, attempts: [...metrics.attempts]})),
      update: vi.fn(async (_id: string, m: any) => m),
    },
    progressService: {assertNoRewatchPending: vi.fn(async () => undefined)},
    courseRepo: {getCourseVersionStatus: vi.fn(async () => 'active')},
    contentLockService: {assertOpenForUser: vi.fn(async () => undefined)},
  };
  const service = new AttemptService(
    deps.quizRepository as any,
    {} as any, // questionRepository
    deps.attemptRepository as any,
    deps.submissionRepository as any,
    deps.userQuizMetricsRepository as any,
    {} as any, // questionService
    {} as any, // questionBankService
    deps.progressService as any,
    {} as any, // feedbackRepository
    {} as any, // itemRepo
    {} as any, // progressRepository
    deps.courseRepo as any,
    {} as any, // studentQuestionRepo
    {} as any, // studentQuestionService
    {} as any, // database
    deps.contentLockService as any,
  );
  (service as any)._withTransaction = async (fn: any) => fn(undefined);
  (service as any)._getQuestionsForAttempt = async () => ({
    questionDetails: [],
    questionRenderViews: [],
  });
  return {service, ...deps};
}

const skipSave = (service: any) =>
  service.save(USER_ID, QUIZ_ID, ATTEMPT_ID, undefined, undefined, true);
const skipSubmit = (service: any) =>
  service.submit(USER_ID, QUIZ_ID, ATTEMPT_ID, [], true);

describe('quiz skip rule helpers', () => {
  it('requires the quiz to allow skipping and enough attempts', () => {
    const allow = {details: {allowSkip: true}};
    expect(canSkipQuiz(allow, MIN_ATTEMPTS_BEFORE_SKIP)).toBe(true);
    expect(canSkipQuiz(allow, MIN_ATTEMPTS_BEFORE_SKIP - 1)).toBe(false);
    expect(
      canSkipQuiz({details: {allowSkip: false}}, MIN_ATTEMPTS_BEFORE_SKIP),
    ).toBe(false);
    expect(canSkipQuiz({details: {}}, 100)).toBe(false);
  });

  it('counts each attempt once', () => {
    const a = new ObjectId();
    const b = new ObjectId();
    expect(
      countDistinctAttempts([{attemptId: a}, {attemptId: a}, {attemptId: b}]),
    ).toBe(2);
    expect(countDistinctAttempts(undefined)).toBe(0);
  });
});

describe('AttemptService skip enforcement', () => {
  it('refuses a skip when the quiz does not allow skipping', async () => {
    const deps = makeService({allowSkip: false, attemptCount: 10});
    await expect(skipSave(deps.service)).rejects.toBeInstanceOf(ForbiddenError);
    expect(deps.attemptRepository.update).not.toHaveBeenCalled();
  });

  it('refuses a skip before enough attempts', async () => {
    const deps = makeService({
      allowSkip: true,
      attemptCount: MIN_ATTEMPTS_BEFORE_SKIP - 1,
    });
    await expect(skipSave(deps.service)).rejects.toBeInstanceOf(ForbiddenError);
    expect(deps.attemptRepository.update).not.toHaveBeenCalled();
  });

  it('does not count a repeated attempt twice', async () => {
    const one = {attemptId: new ObjectId()};
    const deps = makeService({
      allowSkip: true,
      attempts: [
        ...attemptsOf(MIN_ATTEMPTS_BEFORE_SKIP - 2),
        one,
        {attemptId: one.attemptId},
      ],
    });
    await expect(skipSave(deps.service)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('allows a skip once the rules are met', async () => {
    const deps = makeService({
      allowSkip: true,
      attemptCount: MIN_ATTEMPTS_BEFORE_SKIP,
    });
    await expect(skipSave(deps.service)).resolves.toMatchObject({
      status: 'saved',
    });
    expect(deps.attemptRepository.update).toHaveBeenCalledOnce();
    expect(
      (deps.attemptRepository.update.mock.calls[0] as any[])[1].isSkipped,
    ).toBe(true);
  });

  it('still saves ordinary answers on a quiz that cannot be skipped', async () => {
    const deps = makeService({allowSkip: false, attemptCount: 1});
    await expect(
      deps.service.save(USER_ID, QUIZ_ID, ATTEMPT_ID, [], undefined, false),
    ).resolves.toMatchObject({status: 'saved'});
  });

  it('refuses a skipped submission and records nothing', async () => {
    const deps = makeService({allowSkip: false, attemptCount: 10});
    await expect(skipSubmit(deps.service)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(deps.userQuizMetricsRepository.update).not.toHaveBeenCalled();
    expect(deps.submissionRepository.create).not.toHaveBeenCalled();
  });

  it('records a legitimate skipped submission', async () => {
    const deps = makeService({
      allowSkip: true,
      attemptCount: MIN_ATTEMPTS_BEFORE_SKIP,
    });
    await expect(skipSubmit(deps.service)).resolves.toBeNull();
    const saved = (
      deps.userQuizMetricsRepository.update.mock.calls[0] as any[]
    )[1];
    expect(saved.latestAttemptStatus).toBe('SKIPPED');
    expect(saved.skipCount).toBe(1);
  });
});

describe('AttemptService.attempt canSkip', () => {
  it.each([
    [false, 9, false],
    [true, MIN_ATTEMPTS_BEFORE_SKIP - 2, false],
    // This attempt is the MIN_ATTEMPTS_BEFORE_SKIP-th one.
    [true, MIN_ATTEMPTS_BEFORE_SKIP - 1, true],
  ])(
    'allowSkip=%s with %i earlier attempts gives canSkip=%s',
    async (allowSkip, earlier, expected) => {
      const deps = makeService({allowSkip, attemptCount: earlier});
      const result = await deps.service.attempt(USER_ID, QUIZ_ID);
      expect(result.canSkip).toBe(expected);
      expect(result.userAttempts).toBe(earlier + 1);
    },
  );
});
