import {describe, it, expect, vi} from 'vitest';
import {ObjectId} from 'mongodb';
import {QuizItem} from '#courses/classes/transformers/Item.js';
import {QuestionFactory} from '#quizzes/classes/transformers/Question.js';
import {QuestionProcessor} from '#quizzes/question-processing/QuestionProcessor.js';
import {SOLQuestionGrader} from '#quizzes/question-processing/graders/SOLQuestionGrader.js';
import {SMLQuestionGrader} from '#quizzes/question-processing/graders/SMLQuestionGrader.js';
import {OTLQuestionGrader} from '#quizzes/question-processing/graders/OTLQuestionGrader.js';
import {NATQuestionGrader} from '#quizzes/question-processing/graders/NATQuestionGrader.js';
import {DESQuestionGrader} from '#quizzes/question-processing/graders/DESQuestionGrader.js';
import {QuestionRepository} from '#quizzes/repositories/providers/mongodb/QuestionRepository.js';
import {AttemptService} from '#quizzes/services/AttemptService.js';
import {hideExplanationForStartAttempt} from '../utils/functions/hideExplanationForStartAttempt.js';
import {
  normalizeExplanationText,
  resolveIncorrectExplanation,
} from '#quizzes/utils/index.js';

const USER_ID = new ObjectId().toString();

function makeQuiz(overrides: Partial<QuizItem['details']> = {}): QuizItem {
  return {
    _id: new ObjectId(),
    name: 'Test Quiz',
    description: 'Quiz description',
    type: 'QUIZ' as any,
    details: {
      questionBankRefs: [],
      passThreshold: 0.6,
      maxAttempts: 3,
      quizType: 'NO_DEADLINE',
      releaseTime: new Date(),
      questionVisibility: 5,
      approximateTimeToComplete: '00:10:00',
      allowPartialGrading: false,
      allowHint: true,
      showCorrectAnswersAfterSubmission: true,
      showExplanationAfterSubmission: true,
      showScoreAfterSubmission: true,
      allowSkip: false,
      ...overrides,
    },
  } as QuizItem;
}

describe('resolveIncorrectExplanation', () => {
  it('normalizes whitespace and ignores legacy placeholder strings', () => {
    expect(normalizeExplanationText(undefined)).toBeUndefined();
    expect(normalizeExplanationText('   ')).toBeUndefined();
    expect(normalizeExplanationText('Nil')).toBeUndefined();
    expect(normalizeExplanationText('nil')).toBeUndefined();
    expect(normalizeExplanationText('No explanation provided')).toBeUndefined();
    expect(
      normalizeExplanationText('No explanation provided.'),
    ).toBeUndefined();
    expect(normalizeExplanationText('  Use base-10 arithmetic.  ')).toBe(
      'Use base-10 arithmetic.',
    );
  });

  it('prefers question.explanation_text over lot-item explaination', () => {
    expect(
      resolveIncorrectExplanation(
        {explanation_text: 'Question-level explanation'},
        [{text: 'Wrong', explaination: 'Option-level explanation'}],
      ),
    ).toBe('Question-level explanation');
  });

  it('falls back to unique non-placeholder lot-item explaination values', () => {
    expect(
      resolveIncorrectExplanation({}, [
        {text: 'A', explaination: 'Nil'},
        {text: 'B', explaination: 'Option B is false.'},
        {text: 'C', explaination: 'Option B is false.'},
        {text: 'D', explaination: 'Option D is also false.'},
      ]),
    ).toBe('Option B is false.\nOption D is also false.');
  });
});

describe('QuestionFactory backward compatibility', () => {
  it('stores explanation_text when supplied and omits it when absent', () => {
    const withExpl = QuestionFactory.createQuestion(
      {
        question: {
          text: 'What is 2 + 2?',
          type: 'NUMERIC_ANSWER_TYPE',
          isParameterized: false,
          parameters: [],
          timeLimitSeconds: 60,
          points: 2,
          priority: 'LOW',
          explanation_text: 'Adding two pairs gives 4.',
        },
        solution: {
          decimalPrecision: 0,
          lowerLimit: 0,
          upperLimit: 0,
          value: 4,
        },
      },
      USER_ID,
    );
    expect(withExpl.explanation_text).toBe('Adding two pairs gives 4.');

    const legacy = QuestionFactory.createQuestion(
      {
        question: {
          text: 'What is 3 + 3?',
          type: 'NUMERIC_ANSWER_TYPE',
          isParameterized: false,
          parameters: [],
          timeLimitSeconds: 60,
          points: 2,
          priority: 'LOW',
        },
        solution: {
          decimalPrecision: 0,
          lowerLimit: 0,
          upperLimit: 0,
          value: 6,
        },
      },
      USER_ID,
    );
    expect('explanation_text' in legacy).toBe(false);
  });
});

describe('Graders static explanatory feedback for incorrect answers', () => {
  it('SOLQuestionGrader returns explanation_text for incorrect answers and omits it for correct answers', async () => {
    const correctId = new ObjectId();
    const wrongExplId = new ObjectId();
    const wrongNilId = new ObjectId();

    const baseQuestion = {
      _id: new ObjectId(),
      text: 'Pick O(1)',
      type: 'SELECT_ONE_IN_LOT',
      isParameterized: false,
      points: 2,
      timeLimitSeconds: 60,
      priority: 'MEDIUM',
      correctLotItem: {
        _id: correctId,
        text: 'Array index',
        explaination: 'Contiguous memory allows O(1) indexing.',
      },
      incorrectLotItems: [
        {
          _id: wrongExplId,
          text: 'Linked list search',
          explaination: 'Traversing a linked list takes O(n).',
        },
        {
          _id: wrongNilId,
          text: 'Binary search',
          explaination: 'Nil',
        },
      ],
    } as any;

    const quiz = makeQuiz();

    // Correct answer: no explanation_text
    const correctRes = await new SOLQuestionGrader(baseQuestion).grade(
      {lotItemId: correctId},
      quiz,
      undefined,
      ['Array index'],
    );
    expect(correctRes.status).toBe('CORRECT');
    expect(correctRes.answerFeedback).toContain('Correct answer!');
    expect(correctRes.explanation_text).toBeUndefined();

    // Incorrect answer falling back to legacy lot item explaination
    const wrongFallbackRes = await new SOLQuestionGrader(baseQuestion).grade(
      {lotItemId: wrongExplId},
      quiz,
      undefined,
      ['Linked list search'],
    );
    expect(wrongFallbackRes.status).toBe('INCORRECT');
    expect(wrongFallbackRes.explanation_text).toBe(
      'Traversing a linked list takes O(n).',
    );

    // Incorrect answer with placeholder 'Nil' and no explanation_text
    const wrongNoExplRes = await new SOLQuestionGrader(baseQuestion).grade(
      {lotItemId: wrongNilId},
      quiz,
      undefined,
      ['Binary search'],
    );
    expect(wrongNoExplRes.status).toBe('INCORRECT');
    expect(wrongNoExplRes.explanation_text).toBeUndefined();

    // Incorrect answer when question-level explanation_text is set
    const withQuestionExpl = {
      ...baseQuestion,
      explanation_text: 'Arrays support constant-time random access.',
    };
    const wrongQuestionExplRes = await new SOLQuestionGrader(
      withQuestionExpl,
    ).grade({lotItemId: wrongNilId}, quiz, undefined, ['Binary search']);
    expect(wrongQuestionExplRes.status).toBe('INCORRECT');
    expect(wrongQuestionExplRes.explanation_text).toBe(
      'Arrays support constant-time random access.',
    );
  });

  it('SMLQuestionGrader attaches explanation_text only when status is INCORRECT', async () => {
    const c1 = new ObjectId();
    const c2 = new ObjectId();
    const w1 = new ObjectId();

    const question = {
      _id: new ObjectId(),
      text: 'Select primes',
      type: 'SELECT_MANY_IN_LOT',
      isParameterized: false,
      points: 4,
      timeLimitSeconds: 60,
      priority: 'MEDIUM',
      correctLotItems: [
        {_id: c1, text: '2', explaination: '2 is prime.'},
        {_id: c2, text: '3', explaination: '3 is prime.'},
      ],
      incorrectLotItems: [
        {_id: w1, text: '4', explaination: '4 is divisible by 2.'},
      ],
    } as any;

    const fullQuiz = makeQuiz({allowPartialGrading: false});
    const partialQuiz = makeQuiz({allowPartialGrading: true});

    // Correct -> no explanation_text
    const correctRes = await new SMLQuestionGrader(question).grade(
      {lotItemIds: [c1, c2]},
      fullQuiz,
    );
    expect(correctRes.status).toBe('CORRECT');
    expect(correctRes.explanation_text).toBeUndefined();

    // Partial -> preserves partial scoring without explanation_text
    const partialRes = await new SMLQuestionGrader(question).grade(
      {lotItemIds: [c1]},
      partialQuiz,
    );
    expect(partialRes.status).toBe('PARTIAL');
    expect(partialRes.score).toBe(2);
    expect(partialRes.explanation_text).toBeUndefined();

    // Incorrect -> falls back to selected wrong option explaination
    const wrongFallback = await new SMLQuestionGrader(question).grade(
      {lotItemIds: [w1]},
      partialQuiz,
    );
    expect(wrongFallback.status).toBe('INCORRECT');
    expect(wrongFallback.explanation_text).toBe('4 is divisible by 2.');

    // Incorrect where student missed a correct option without picking a wrong one:
    // does not leak correct option explaination when question.explanation_text is absent
    const missedCorrectNoLeak = await new SMLQuestionGrader(question).grade(
      {lotItemIds: [c1]},
      fullQuiz,
    );
    expect(missedCorrectNoLeak.status).toBe('INCORRECT');
    expect(missedCorrectNoLeak.explanation_text).toBeUndefined();

    // Incorrect with question-level explanation_text
    const withExpl = {
      ...question,
      explanation_text: 'A prime has exactly two positive divisors.',
    };
    const wrongWithQuestionExpl = await new SMLQuestionGrader(withExpl).grade(
      {lotItemIds: [c1]},
      fullQuiz,
    );
    expect(wrongWithQuestionExpl.status).toBe('INCORRECT');
    expect(wrongWithQuestionExpl.explanation_text).toBe(
      'A prime has exactly two positive divisors.',
    );
  });

  it('OTLQuestionGrader attaches explanation_text for INCORRECT only', async () => {
    const id1 = new ObjectId();
    const id2 = new ObjectId();

    const question = {
      _id: new ObjectId(),
      text: 'Order steps',
      type: 'ORDER_THE_LOTS',
      isParameterized: false,
      points: 2,
      timeLimitSeconds: 60,
      priority: 'LOW',
      explanation_text: 'Always collect data before training.',
      ordering: [
        {lotItem: {_id: id1, text: 'Collect', explaination: ''}, order: 1},
        {lotItem: {_id: id2, text: 'Train', explaination: ''}, order: 2},
      ],
    } as any;

    const correctRes = await new OTLQuestionGrader(question).grade(
      {
        orders: [
          {order: 1, lotItemId: id1},
          {order: 2, lotItemId: id2},
        ],
      },
      makeQuiz(),
    );
    expect(correctRes.status).toBe('CORRECT');
    expect(correctRes.explanation_text).toBeUndefined();

    const wrongRes = await new OTLQuestionGrader(question).grade(
      {
        orders: [
          {order: 1, lotItemId: id2},
          {order: 2, lotItemId: id1},
        ],
      },
      makeQuiz(),
    );
    expect(wrongRes.status).toBe('INCORRECT');
    expect(wrongRes.explanation_text).toBe(
      'Always collect data before training.',
    );
  });

  it('NATQuestionGrader attaches explanation_text for incorrect answers and works without it', async () => {
    const question = {
      _id: new ObjectId(),
      text: '2 + 2 = ?',
      type: 'NUMERIC_ANSWER_TYPE',
      isParameterized: false,
      points: 5,
      timeLimitSeconds: 30,
      priority: 'LOW',
      decimalPrecision: 0,
      lowerLimit: 0,
      upperLimit: 0,
      value: 4,
      explanation_text: '2 + 2 equals 4.',
    } as any;

    const quiz = makeQuiz();

    const wrongRes = await new NATQuestionGrader(question).grade(
      {value: 5},
      quiz,
    );
    expect(wrongRes.status).toBe('INCORRECT');
    expect(wrongRes.answerFeedback).toContain('Incorrect.');
    expect(wrongRes.explanation_text).toBe('2 + 2 equals 4.');

    const correctRes = await new NATQuestionGrader(question).grade(
      {value: 4},
      quiz,
    );
    expect(correctRes.status).toBe('CORRECT');
    expect(correctRes.explanation_text).toBeUndefined();

    const withoutExpl = {...question, explanation_text: undefined};
    const wrongWithoutExpl = await new NATQuestionGrader(withoutExpl).grade(
      {value: 5},
      quiz,
    );
    expect(wrongWithoutExpl.status).toBe('INCORRECT');
    expect(wrongWithoutExpl.explanation_text).toBeUndefined();
  });

  it('DESQuestionGrader preserves placeholder PARTIAL grading and only attaches explanation_text if INCORRECT', async () => {
    const question = {
      _id: new ObjectId(),
      text: 'Explain HTTP.',
      type: 'DESCRIPTIVE',
      isParameterized: false,
      points: 5,
      timeLimitSeconds: 60,
      priority: 'LOW',
      solutionText: 'Stateless application protocol.',
      explanation_text: 'HTTP is a stateless request-response protocol.',
    } as any;

    const grader = new DESQuestionGrader(question);
    const partialRes = await grader.grade(
      {answerText: 'Some answer'},
      makeQuiz(),
    );
    expect(partialRes.status).toBe('PARTIAL');
    expect(partialRes.explanation_text).toBeUndefined();

    vi.spyOn(grader as any, 'evaluateAnswerWithLLM').mockResolvedValueOnce({
      status: 'INCORRECT',
      score: 0,
      feedback: 'Incorrect response.',
    });
    const incorrectRes = await grader.grade(
      {answerText: 'Wrong answer'},
      makeQuiz(),
    );
    expect(incorrectRes.status).toBe('INCORRECT');
    expect(incorrectRes.explanation_text).toBe(
      'HTTP is a stateless request-response protocol.',
    );
  });
});

describe('Pre-submission & post-submission explanation visibility', () => {
  it('hideExplanationForStartAttempt strips both explanation_text and lotItem.explaination', () => {
    const attempt: any = {
      attemptId: new ObjectId().toString(),
      questionRenderViews: [
        {
          _id: new ObjectId(),
          type: 'SELECT_ONE_IN_LOT',
          text: 'Q1',
          explanation_text: 'Secret static explanation',
          lotItems: [
            {_id: new ObjectId(), text: 'Opt A', explaination: 'Secret A'},
            {_id: new ObjectId(), text: 'Opt B', explaination: 'Secret B'},
          ],
        },
        {
          _id: new ObjectId(),
          type: 'NUMERIC_ANSWER_TYPE',
          text: 'Q2',
          explanation_text: 'Secret NAT explanation',
        },
      ],
    };

    const sanitized = hideExplanationForStartAttempt(attempt);
    for (const q of sanitized.questionRenderViews as any[]) {
      expect(q.explanation_text).toBeUndefined();
      expect('explanation_text' in q).toBe(false);
      if (q.lotItems) {
        for (const item of q.lotItems) {
          expect(item.explaination).toBeUndefined();
          expect('explaination' in item).toBe(false);
        }
      }
    }
  });

  it('QuestionProcessor.render omits explanation_text and correct answers for all question types', () => {
    const nat = QuestionFactory.createQuestion(
      {
        question: {
          text: 'Q',
          type: 'NUMERIC_ANSWER_TYPE',
          isParameterized: false,
          parameters: [],
          timeLimitSeconds: 30,
          points: 2,
          priority: 'LOW',
          explanation_text: 'Secret explanation',
        },
        solution: {
          decimalPrecision: 0,
          lowerLimit: 4,
          upperLimit: 4,
          value: 4,
        },
      },
      USER_ID,
    );
    const renderedNat = new QuestionProcessor(nat).render() as any;
    expect(renderedNat.explanation_text).toBeUndefined();
    expect(renderedNat.value).toBeUndefined();
    expect(renderedNat.lowerLimit).toBeUndefined();
    expect(renderedNat.upperLimit).toBeUndefined();

    const des = QuestionFactory.createQuestion(
      {
        question: {
          text: 'Describe',
          type: 'DESCRIPTIVE',
          isParameterized: false,
          parameters: [],
          timeLimitSeconds: 30,
          points: 2,
          priority: 'LOW',
          explanation_text: 'Secret DES explanation',
        },
        solution: {solutionText: 'Secret model answer'},
      },
      USER_ID,
    );
    const renderedDes = new QuestionProcessor(des).render() as any;
    expect(renderedDes.explanation_text).toBeUndefined();
    expect(renderedDes.solutionText).toBeUndefined();
  });

  it('QuestionRepository.getByIdWithoutExplanation projects out explanation_text', async () => {
    const findOne = vi.fn(async () => ({_id: new ObjectId(), text: 'Q'}));
    const repo = new QuestionRepository({
      getCollection: async () => ({findOne}),
    } as any);

    const qId = new ObjectId().toString();
    await repo.getByIdWithoutExplanation(qId);

    expect(findOne).toHaveBeenCalledWith(
      {_id: new ObjectId(qId)},
      expect.objectContaining({
        projection: expect.objectContaining({
          explanation_text: 0,
          'correctLotItem.explaination': 0,
          'incorrectLotItems.explaination': 0,
          'correctLotItems.explaination': 0,
          'ordering.lotItem.explaination': 0,
        }),
      }),
    );
  });

  it('AttemptService._buildGradingResult respects showExplanationAfterSubmission', () => {
    const service: any = Object.create(AttemptService.prototype);
    const grading = {
      totalScore: 0,
      totalMaxScore: 2,
      gradingStatus: 'FAILED',
      overallFeedback: [
        {
          questionId: new ObjectId(),
          status: 'INCORRECT' as const,
          score: 0,
          answerFeedback: 'Incorrect answer.',
          explanation_text: 'Static explanation here.',
        },
      ],
    };

    const withExpl = service._buildGradingResult(
      makeQuiz({
        showCorrectAnswersAfterSubmission: false,
        showExplanationAfterSubmission: true,
      }),
      grading,
    );
    expect(withExpl.overallFeedback?.[0].explanation_text).toBe(
      'Static explanation here.',
    );

    const withoutExpl = service._buildGradingResult(
      makeQuiz({
        showCorrectAnswersAfterSubmission: true,
        showExplanationAfterSubmission: false,
      }),
      grading,
    );
    expect(withoutExpl.overallFeedback?.[0].status).toBe('INCORRECT');
    expect(withoutExpl.overallFeedback?.[0].explanation_text).toBeUndefined();
    expect('explanation_text' in (withoutExpl.overallFeedback?.[0] ?? {})).toBe(
      false,
    );

    const hiddenAll = service._buildGradingResult(
      makeQuiz({
        showCorrectAnswersAfterSubmission: false,
        showExplanationAfterSubmission: false,
      }),
      grading,
    );
    expect(hiddenAll.overallFeedback).toBeUndefined();
  });
});
