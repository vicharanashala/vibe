import {describe, it, expect, vi, beforeAll} from 'vitest';
import {ObjectId} from 'mongodb';
import {Container} from 'inversify';
import {sharedContainerModule} from '#root/container.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {
  DESQuestionGrader,
  DES_PENDING_REVIEW_FEEDBACK,
} from '#quizzes/question-processing/graders/DESQuestionGrader.js';
import {SubmissionRepository} from '#quizzes/repositories/providers/mongodb/SubmissionRepository.js';

// Grading of non-descriptive questions is not under test: each answer
// carries a `correct` flag and scores the question's points when true.
// Descriptive questions go through the real DESQuestionGrader.
vi.mock('#quizzes/question-processing/QuestionProcessor.js', async () => {
  const {DESQuestionGrader} = await import(
    '#quizzes/question-processing/graders/DESQuestionGrader.js'
  );
  return {
    QuestionProcessor: class {
      constructor(private question: any) {}
      async grade(answer: any, quiz: any) {
        if (this.question.type === 'DESCRIPTIVE') {
          return new DESQuestionGrader(this.question).grade(answer, quiz);
        }
        return {
          questionId: this.question._id.toString(),
          status: answer?.correct ? 'CORRECT' : 'INCORRECT',
          score: answer?.correct ? this.question.points : 0,
        };
      }
    },
  };
});
vi.mock('#quizzes/utils/index.js', async importOriginal => ({
  ...(await importOriginal<any>()),
  getSelectedItemTexts: () => [],
}));

const {AttemptService} = await import('../services/AttemptService.js');
const {QuizService} = await import('../services/QuizService.js');

/**
 * Descriptive (essay) answers are not graded automatically: they score 0, are
 * marked PENDING for an instructor, and are left out of pass/fail. A quiz with
 * only descriptive questions is PENDING until an instructor regrades it.
 */

const USER_ID = '64b0000000000000000000a1';
const QUIZ_ID = '64b0000000000000000000a2';
const ATTEMPT_ID = '64b0000000000000000000a3';
const SUBMISSION_ID = '64b0000000000000000000a4';
const COURSE_ID = '64b0000000000000000000a5';
const VERSION_ID = '64b0000000000000000000a6';
const MCQ1 = '64b0000000000000000000b1';
const MCQ2 = '64b0000000000000000000b2';
const ESSAY = '64b0000000000000000000b3';
const ESSAY2 = '64b0000000000000000000b4';
const PEER = '64b0000000000000000000c1';

const QUESTION_TYPES: Record<string, string> = {
  [MCQ1]: 'SELECT_ONE_IN_LOT',
  [MCQ2]: 'SELECT_ONE_IN_LOT',
  [ESSAY]: 'DESCRIPTIVE',
  [ESSAY2]: 'DESCRIPTIVE',
  [PEER]: 'SELECT_ONE_IN_LOT',
};

function makeAttempt(questionIds: string[], peer = false): any {
  const questionDetails: any[] = questionIds.map(id => ({
    questionId: new ObjectId(id),
  }));
  if (peer) {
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

function makeAttemptService(attempt: any, overrides: Record<string, any> = {}) {
  const quiz = {
    _id: new ObjectId(QUIZ_ID),
    details: {
      quizType: 'NO_DEADLINE',
      passThreshold: 1,
      showScoreAfterSubmission: true,
    },
  };
  const deps = {
    quizRepository: {getById: vi.fn(async () => quiz)},
    attemptRepository: {
      getById: vi.fn(async () => attempt),
      update: vi.fn(async () => undefined),
    },
    submissionRepository: {
      get: vi.fn(async () => null),
      create: vi.fn(async () => SUBMISSION_ID),
      update: vi.fn(async () => undefined),
    },
    userQuizMetricsRepository: {
      get: vi.fn(async () => ({
        _id: new ObjectId(),
        attempts: [{attemptId: new ObjectId(ATTEMPT_ID)}],
      })),
      update: vi.fn(async () => ({})),
    },
    questionService: {
      getById: vi.fn(async (id: string) => ({
        _id: new ObjectId(id),
        type: QUESTION_TYPES[id],
        points: 2,
      })),
    },
    progressService: {
      handleQuizeProgressAfterSubmission: vi.fn(async () => undefined),
    },
    itemRepo: {findItemsGroupByItemId: vi.fn(async () => null)},
    progressRepository: {isItemCompleted: vi.fn(async () => false)},
    courseRepo: {getCourseVersionStatus: vi.fn(async () => 'active')},
    ...overrides,
  };

  const service = new AttemptService(
    deps.quizRepository as any,
    {} as any, // questionRepository
    deps.attemptRepository as any,
    deps.submissionRepository as any,
    deps.userQuizMetricsRepository as any,
    deps.questionService as any,
    {} as any, // questionBankService
    deps.progressService as any,
    {} as any, // feedbackRepository
    deps.itemRepo as any,
    deps.progressRepository as any,
    deps.courseRepo as any,
    {} as any, // studentQuestionRepo
    {} as any, // studentQuestionService
    {} as any, // database
    {} as any, // contentLockService
  );
  (service as any)._assertQuizInCourseVersion = async () => undefined;
  (service as any)._withTransaction = async (fn: any) => fn(undefined);
  return {service, ...deps};
}

const mcq = (questionId: string, correct = true): any => ({
  questionId,
  questionType: 'SELECT_ONE_IN_LOT',
  answer: {lotItemId: '64b0000000000000000000f1', correct},
});
const essay = (questionId: string, answerText: string): any => ({
  questionId,
  questionType: 'DESCRIPTIVE',
  answer: {answerText},
});

const grade = (service: any, answers: any[]) =>
  service._grade(ATTEMPT_ID, QUIZ_ID, answers);

describe('DESQuestionGrader', () => {
  const question: any = {
    _id: new ObjectId(ESSAY),
    type: 'DESCRIPTIVE',
    points: 5,
    solutionText: 'A model answer',
  };

  it.each([
    ['an empty answer', ''],
    ['a junk answer', 'asdf'],
    ['a long answer', 'A thoughtful answer. '.repeat(200)],
  ])('gives %s no marks and marks it for review', async (_label, text) => {
    const feedback = await new DESQuestionGrader(question).grade(
      {answerText: text},
      {} as any,
    );
    expect(feedback).toMatchObject({
      status: 'PENDING',
      score: 0,
      answerFeedback: DES_PENDING_REVIEW_FEEDBACK,
    });
  });
});

describe('AttemptService._grade with descriptive questions', () => {
  it('decides pass/fail on the other questions and flags the essay', async () => {
    const {service} = makeAttemptService(makeAttempt([MCQ1, MCQ2, ESSAY]));
    const result = await grade(service, [
      mcq(MCQ1),
      mcq(MCQ2),
      essay(ESSAY, ''),
    ]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result.totalScore).toBe(4);
    expect(result.totalMaxScore).toBe(4); // essay points not included
    expect(result.pendingReview).toBe(true);
    const essayFeedback = result.overallFeedback.find(
      (f: any) => f.questionId.toString() === ESSAY,
    );
    expect(essayFeedback).toMatchObject({status: 'PENDING', score: 0});
  });

  it('does not let an essay make up for wrong answers', async () => {
    const {service} = makeAttemptService(makeAttempt([MCQ1, MCQ2, ESSAY]));
    const result = await grade(service, [
      mcq(MCQ1),
      mcq(MCQ2, false),
      essay(ESSAY, 'A long and careful answer'),
    ]);
    expect(result.gradingStatus).toBe('FAILED');
    expect(result.totalScore).toBe(2);
    expect(result.pendingReview).toBe(true);
  });

  it('holds an essay-only quiz for review instead of passing it', async () => {
    const {service} = makeAttemptService(makeAttempt([ESSAY, ESSAY2]));
    const result = await grade(service, [essay(ESSAY, ''), essay(ESSAY2, 'x')]);
    expect(result.gradingStatus).toBe('PENDING');
    expect(result.totalScore).toBe(0);
    expect(result.totalMaxScore).toBe(0);
    expect(result.pendingReview).toBe(true);
  });

  it('still requires the essay to be answered', async () => {
    const {service} = makeAttemptService(makeAttempt([MCQ1, ESSAY]));
    const result = await grade(service, [mcq(MCQ1)]);
    expect(result.gradingStatus).toBe('FAILED');
  });

  it('leaves quizzes without essays unchanged', async () => {
    const {service} = makeAttemptService(makeAttempt([MCQ1, MCQ2], true));
    const result = await grade(service, [mcq(MCQ1), mcq(MCQ2)]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result.totalMaxScore).toBe(4);
    expect(result).not.toHaveProperty('pendingReview');
  });

  it('still passes a quiz with only peer questions', async () => {
    const {service} = makeAttemptService(makeAttempt([], true));
    const result = await grade(service, []);
    expect(result.gradingStatus).toBe('PASSED');
    expect(result).not.toHaveProperty('pendingReview');
  });
});

describe('AttemptService.submit with descriptive questions', () => {
  const submit = (service: any, answers: any[]) =>
    service.submit(
      USER_ID,
      QUIZ_ID,
      ATTEMPT_ID,
      answers,
      false,
      COURSE_ID,
      VERSION_ID,
    );

  it('neither moves the learner on nor sends them back while pending review', async () => {
    const deps = makeAttemptService(makeAttempt([ESSAY]));
    const result = await submit(deps.service, [essay(ESSAY, 'my answer')]);
    expect(result.gradingStatus).toBe('PENDING');
    expect(deps.submissionRepository.update).toHaveBeenCalledWith(
      SUBMISSION_ID,
      {
        gradingResult: expect.objectContaining({
          gradingStatus: 'PENDING',
          pendingReview: true,
        }),
      },
    );
    expect(
      deps.progressService.handleQuizeProgressAfterSubmission,
    ).not.toHaveBeenCalled();
  });

  it('moves the learner on when the other questions pass', async () => {
    const deps = makeAttemptService(makeAttempt([MCQ1, ESSAY]));
    const result = await submit(deps.service, [
      mcq(MCQ1),
      essay(ESSAY, 'my answer'),
    ]);
    expect(result.gradingStatus).toBe('PASSED');
    expect(
      deps.progressService.handleQuizeProgressAfterSubmission,
    ).toHaveBeenCalledOnce();
    const args = deps.progressService.handleQuizeProgressAfterSubmission.mock
      .calls[0] as any[];
    expect(args[4]).toBe(true); // isPassed
  });
});

describe('QuizService.regradeSubmission', () => {
  function makeQuizService(
    gradingStatus: string,
    currentItem: string = QUIZ_ID,
  ) {
    const stored: any = {
      _id: new ObjectId(SUBMISSION_ID),
      quizId: QUIZ_ID,
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      gradingResult: {gradingStatus, totalScore: 0, pendingReview: true},
    };
    const submissionRepo = {
      getById: vi.fn(async () => stored),
      update: vi.fn(async (_id: string, s: any) => s),
    };
    const progressService = {
      handleQuizeProgressAfterSubmission: vi.fn(async () => undefined),
    };
    const progressRepository = {
      findProgress: vi.fn(async () => ({
        currentItem: new ObjectId(currentItem),
      })),
    };
    const service = new QuizService(
      {} as any, // database
      {} as any, // attemptRepo
      submissionRepo as any,
      {} as any, // questionBankService
      {} as any, // quizRepo
      {} as any, // questionBankRepo
      {} as any, // userQuizMetricsRepo
      {} as any, // courseRepo
      {} as any, // enrollmentRepo
      progressService as any,
      progressRepository as any,
    );
    (service as any)._withTransaction = async (fn: any) => fn(undefined);
    return {service, submissionRepo, progressService};
  }
  const course = {courseId: COURSE_ID, versionId: VERSION_ID};

  it('clears the review flag', async () => {
    const {service, submissionRepo} = makeQuizService('PASSED');
    await service.regradeSubmission(
      SUBMISSION_ID,
      QUIZ_ID,
      {gradingStatus: 'PASSED', totalScore: 5},
      course,
    );
    const saved = submissionRepo.update.mock.calls[0][1] as any;
    expect(saved.gradingResult).toMatchObject({
      gradingStatus: 'PASSED',
      totalScore: 5,
      pendingReview: false,
    });
  });

  it('moves the learner on when a pending submission is passed', async () => {
    const {service, progressService} = makeQuizService('PENDING');
    await service.regradeSubmission(
      SUBMISSION_ID,
      QUIZ_ID,
      {gradingStatus: 'PASSED'},
      course,
    );
    expect(
      progressService.handleQuizeProgressAfterSubmission,
    ).toHaveBeenCalledOnce();
    const args = progressService.handleQuizeProgressAfterSubmission.mock
      .calls[0] as any[];
    expect(args.slice(0, 5)).toEqual([
      USER_ID,
      QUIZ_ID,
      COURSE_ID,
      VERSION_ID,
      true,
    ]);
  });

  it('applies a failed review like an automatic fail', async () => {
    const {service, progressService} = makeQuizService('PENDING');
    await service.regradeSubmission(
      SUBMISSION_ID,
      QUIZ_ID,
      {gradingStatus: 'FAILED'},
      course,
    );
    const args = progressService.handleQuizeProgressAfterSubmission.mock
      .calls[0] as any[];
    expect(args[4]).toBe(false);
  });

  it('leaves progress alone if the learner is no longer on the quiz', async () => {
    const {service, progressService} = makeQuizService(
      'PENDING',
      '64b0000000000000000000e9',
    );
    await service.regradeSubmission(
      SUBMISSION_ID,
      QUIZ_ID,
      {gradingStatus: 'PASSED'},
      course,
    );
    expect(
      progressService.handleQuizeProgressAfterSubmission,
    ).not.toHaveBeenCalled();
  });

  it('leaves progress alone when the submission was not pending', async () => {
    const {service, progressService} = makeQuizService('FAILED');
    await service.regradeSubmission(
      SUBMISSION_ID,
      QUIZ_ID,
      {gradingStatus: 'PASSED'},
      course,
    );
    expect(
      progressService.handleQuizeProgressAfterSubmission,
    ).not.toHaveBeenCalled();
  });
});

describe(
  'SubmissionRepository pending-review filter -- real MongoDB',
  {timeout: 60000},
  () => {
    let db: MongoDatabase;
    let repo: SubmissionRepository;

    beforeAll(async () => {
      const container = new Container();
      await container.load(sharedContainerModule);
      db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
      await db.connect();
      repo = new SubmissionRepository(db);
    });

    it('lists only submissions awaiting review', async () => {
      const quizId = new ObjectId();
      const collection = await db.getCollection('quiz_submission_results');
      const make = (gradingResult: any) => ({
        quizId,
        userId: new ObjectId(),
        attemptId: new ObjectId(),
        submittedAt: new Date(),
        gradingResult,
      });
      await collection.insertMany([
        make({gradingStatus: 'PENDING', pendingReview: true}),
        make({gradingStatus: 'PASSED', pendingReview: true}),
        make({gradingStatus: 'PASSED', pendingReview: false}),
        make({gradingStatus: 'FAILED'}),
      ]);

      const pending = await repo.getByQuizId(quizId.toString(), undefined, {
        pendingReview: 'true',
      });
      expect(pending.data).toHaveLength(2);
      expect(
        pending.data.map((s: any) => s.gradingResult.gradingStatus).sort(),
      ).toEqual(['PASSED', 'PENDING']);

      const all = await repo.getByQuizId(quizId.toString(), undefined, {});
      expect(all.data).toHaveLength(4);
    });
  },
);
