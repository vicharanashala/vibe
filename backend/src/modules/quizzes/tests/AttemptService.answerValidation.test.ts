import {describe, it, expect, vi, beforeEach} from 'vitest';
import {ObjectId} from 'mongodb';
import {BadRequestError} from 'routing-controllers';

// Grading itself is not under test here: each answer carries a `correct`
// flag and scores the question's points when true.
vi.mock('#quizzes/question-processing/QuestionProcessor.js', () => ({
  QuestionProcessor: class {
    constructor(private question: any) {}
    async grade(answer: any) {
      return {
        questionId: this.question._id.toString(),
        status: answer?.correct ? 'CORRECT' : 'INCORRECT',
        score: answer?.correct ? this.question.points : 0,
      };
    }
  },
}));
vi.mock('#quizzes/utils/index.js', async importOriginal => ({
  ...(await importOriginal<any>()),
  getSelectedItemTexts: () => [],
}));

const {AttemptService} = await import('../services/AttemptService.js');

/**
 * Unit tests for attempt answer validation: answers must belong to the
 * attempt's own questions, each question is answered at most once, and
 * grading is driven by the attempt's questions rather than by the submitted
 * answer list.
 */

const USER_ID = '64b0000000000000000000a1';
const QUIZ_ID = '64b0000000000000000000a2';
const ATTEMPT_ID = '64b0000000000000000000a3';
const Q1 = '64b0000000000000000000b1';
const Q2 = '64b0000000000000000000b2';
const Q3 = '64b0000000000000000000b3';
const PEER = '64b0000000000000000000c1';
const OTHER_QUIZ_Q = '64b0000000000000000000d1';

function makeAttempt(withPeer = false): any {
  const questionDetails: any[] = [Q1, Q2, Q3].map(id => ({
    questionId: new ObjectId(id),
  }));
  if (withPeer) {
    questionDetails.push({
      questionId: new ObjectId(PEER),
      source: 'STUDENT_GENERATED',
    });
  }
  return {
    _id: new ObjectId(ATTEMPT_ID),
    userId: USER_ID,
    quizId: QUIZ_ID,
    questionDetails,
  };
}

function makeService(attempt: any) {
  const attemptRepository: any = {
    getById: vi.fn(async () => attempt),
    update: vi.fn(async () => undefined),
  };
  const quizRepository: any = {
    getById: vi.fn(async () => ({
      _id: new ObjectId(QUIZ_ID),
      details: {quizType: 'NO_DEADLINE', passThreshold: 1},
    })),
  };
  const questionService: any = {
    getById: vi.fn(async (id: string) => ({_id: new ObjectId(id), points: 1})),
  };

  const service = new AttemptService(
    quizRepository,
    {} as any, // questionRepository
    attemptRepository,
    {} as any, // submissionRepository
    {} as any, // userQuizMetricsRepository
    questionService,
    {} as any, // questionBankService
    {} as any, // progressService
    {} as any, // feedbackRepository
    {} as any, // itemRepo
    {} as any, // progressRepository
    {} as any, // courseRepo
    {} as any, // studentQuestionRepo
    {} as any, // studentQuestionService
    {} as any, // database
    {} as any, // contentLockService
  );
  (service as any)._withTransaction = async (fn: any) => fn(undefined);
  return {service, attemptRepository, questionService};
}

const answer = (questionId: string, correct = true): any => ({
  questionId,
  questionType: 'NUMERIC_ANSWER_TYPE',
  answer: {value: 1, correct},
});

const grade = (service: any, answers: any[]) =>
  service._grade(ATTEMPT_ID, QUIZ_ID, answers);

describe('AttemptService._grade', () => {
  it('passes a complete, correct submission', async () => {
    const {service} = makeService(makeAttempt());
    const result = await grade(service, [answer(Q1), answer(Q2), answer(Q3)]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result.totalScore).toBe(3);
    expect(result.totalMaxScore).toBe(3);
  });

  it('scores a repeated answer only once and fails the incomplete attempt', async () => {
    const {service} = makeService(makeAttempt());
    const result = await grade(service, [answer(Q1), answer(Q1), answer(Q1)]);
    expect(result.gradingStatus).toBe('FAILED');
    expect(result.totalScore).toBe(1);
    expect(result.overallFeedback).toHaveLength(1);
  });

  it('never grades an answer for a question outside the attempt', async () => {
    const {service, questionService} = makeService(makeAttempt());
    const result = await grade(service, [
      answer(Q1),
      answer(Q2),
      answer(OTHER_QUIZ_Q),
    ]);
    expect(result.gradingStatus).toBe('FAILED');
    expect(result.totalScore).toBe(2);
    expect(questionService.getById).not.toHaveBeenCalledWith(
      OTHER_QUIZ_Q,
      expect.anything(),
    );
  });

  it('fails when the answer count is right but the questions are not', async () => {
    const {service} = makeService(makeAttempt());
    const result = await grade(service, [
      answer(Q1),
      answer(OTHER_QUIZ_Q),
      answer(OTHER_QUIZ_Q),
    ]);
    expect(result.gradingStatus).toBe('FAILED');
  });

  it('keeps peer (student-generated) questions optional and ungraded', async () => {
    const {service} = makeService(makeAttempt(true));
    const result = await grade(service, [answer(Q1), answer(Q2), answer(Q3)]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result.totalMaxScore).toBe(3);
  });

  it('ignores an answer to a peer question when grading', async () => {
    const {service} = makeService(makeAttempt(true));
    const result = await grade(service, [
      answer(Q1),
      answer(Q2),
      answer(Q3),
      answer(PEER),
    ]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result.overallFeedback).toHaveLength(3);
  });
});

describe('AttemptService.save answer validation', () => {
  let attempt: any;
  beforeEach(() => {
    attempt = makeAttempt(true);
  });

  const save = (service: any, answers: any, isSkipped?: boolean) =>
    service.save(USER_ID, QUIZ_ID, ATTEMPT_ID, answers, undefined, isSkipped);

  it("saves a partial set of the attempt's own answers", async () => {
    const {service, attemptRepository} = makeService(attempt);
    await expect(
      save(service, [answer(Q1), answer(PEER)]),
    ).resolves.toMatchObject({
      status: 'saved',
    });
    expect(attemptRepository.update).toHaveBeenCalledOnce();
  });

  it('rejects an answer whose question is not in the attempt', async () => {
    const {service, attemptRepository} = makeService(attempt);
    await expect(
      save(service, [answer(Q1), answer(OTHER_QUIZ_Q)]),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(attemptRepository.update).not.toHaveBeenCalled();
  });

  it('rejects a question answered more than once', async () => {
    const {service, attemptRepository} = makeService(attempt);
    await expect(
      save(service, [answer(Q1), answer(Q2), answer(Q1)]),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(attemptRepository.update).not.toHaveBeenCalled();
  });

  it('rejects an answer with no question ID', async () => {
    const {service} = makeService(attempt);
    await expect(
      save(service, [
        {questionType: 'NUMERIC_ANSWER_TYPE', answer: {value: 1}},
      ]),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects answers that are not a list', async () => {
    const {service} = makeService(attempt);
    await expect(save(service, {questionId: Q1})).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it('does not validate answers for a skip', async () => {
    const {service, attemptRepository} = makeService(attempt);
    // A student who is allowed to skip: skipping is on, after five attempts.
    (service as any).quizRepository = {
      getById: async () => ({details: {allowSkip: true}}),
    };
    (service as any).userQuizMetricsRepository = {
      get: async () => ({
        attempts: Array.from({length: 5}, () => ({attemptId: new ObjectId()})),
      }),
    };
    await expect(save(service, undefined, true)).resolves.toMatchObject({
      status: 'saved',
    });
    expect(attemptRepository.update).toHaveBeenCalledOnce();
  });
});
