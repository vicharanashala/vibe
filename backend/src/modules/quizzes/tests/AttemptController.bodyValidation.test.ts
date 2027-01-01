import {describe, it, expect, vi, beforeAll, beforeEach} from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  createParamDecorator,
  useContainer,
  useExpressServer,
} from 'routing-controllers';

// The real @Ability decorator resolves the user through Firebase and the
// enrollment service; these tests only exercise request-body handling.
const USER_ID = '64b0000000000000000000e1';
vi.mock('#root/shared/functions/AbilityDecorator.js', () => ({
  Ability: () =>
    createParamDecorator({
      required: false,
      value: () => ({
        ability: {can: () => true},
        user: {_id: USER_ID},
        authenticatedUser: {enrollments: []},
      }),
    }),
}));

const {AttemptController} = await import('../controllers/AttemptController.js');

/**
 * HTTP-level tests for the quiz attempt start / save / submit bodies: they
 * are parsed as JSON and validated strictly, so malformed or unexpected
 * payloads get a 400 before reaching the service.
 */

const QUIZ_ID = '64b0000000000000000000a2';
const ATTEMPT_ID = '64b0000000000000000000a3';
const Q1 = '64b0000000000000000000b1';
const Q2 = '64b0000000000000000000b2';
const LOT_ITEM = '64b0000000000000000000f1';
const COURSE_ID = '64b0000000000000000000c1';
const VERSION_ID = '64b0000000000000000000c2';

const attemptService = {
  attempt: vi.fn(async () => ({
    attemptId: ATTEMPT_ID,
    questionRenderViews: [],
  })),
  save: vi.fn(async () => ({status: 'saved', message: 'ok'})),
  submit: vi.fn(async (): Promise<any> => ({gradingStatus: 'PASSED'})),
};

let app: express.Express;

beforeAll(() => {
  const controller = new AttemptController(
    attemptService as any,
    {
      getCourseAndVersionByItemId: async () => ({
        courseId: COURSE_ID,
        versionId: VERSION_ID,
      }),
    } as any,
  );
  useContainer({get: () => controller} as any);
  app = express();
  useExpressServer(app, {
    controllers: [AttemptController],
    validation: true,
    defaultErrorHandler: true,
    authorizationChecker: async () => true,
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  attemptService.submit.mockResolvedValue({gradingStatus: 'PASSED'});
});

const saveUrl = `/quizzes/${QUIZ_ID}/attempt/${ATTEMPT_ID}/save`;
const submitUrl = `/quizzes/${QUIZ_ID}/attempt/${ATTEMPT_ID}/submit`;
const startUrl = `/quizzes/${QUIZ_ID}/attempt`;

const solAnswer = (questionId = Q1, extra: Record<string, unknown> = {}) => ({
  questionId,
  questionType: 'SELECT_ONE_IN_LOT',
  answer: {lotItemId: LOT_ITEM},
  ...extra,
});
const natAnswer = (questionId = Q2) => ({
  questionId,
  questionType: 'NUMERIC_ANSWER_TYPE',
  answer: {value: 6},
});

describe('POST save', () => {
  it('accepts the body the frontend sends', async () => {
    const res = await request(app)
      .post(saveUrl)
      .send({answers: [solAnswer(), natAnswer()], cohortId: ''});
    expect(res.status).toBe(200);
    expect(attemptService.save).toHaveBeenCalledOnce();
    const [, , , answers, cohortId] = attemptService.save.mock
      .calls[0] as any[];
    expect(answers).toHaveLength(2);
    expect(answers[0].answer.lotItemId).toBe(LOT_ITEM);
    expect(cohortId).toBe('');
  });

  it('keeps the thumb on a peer answer', async () => {
    const res = await request(app)
      .post(saveUrl)
      .send({answers: [solAnswer(Q1, {thumb: 'UP'})]});
    expect(res.status).toBe(200);
    const [, , , answers] = attemptService.save.mock.calls[0] as any[];
    expect(answers[0].thumb).toBe('UP');
  });

  it.each([['malformed JSON', '{"answers": [', 'application/json']])(
    'rejects %s',
    async (_label, raw, type) => {
      const res = await request(app)
        .post(saveUrl)
        .set('Content-Type', type)
        .send(raw);
      expect(res.status).toBe(400);
      expect(attemptService.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a missing answers list', {cohortId: ''}],
    ['answers that are not a list', {answers: {questionId: Q1}}],
    ['an unknown top-level property', {answers: [solAnswer()], extra: true}],
    [
      'an unknown property on an answer',
      {answers: [solAnswer(Q1, {score: 1})]},
    ],
    [
      'an unknown property inside an answer value',
      {
        answers: [
          {...solAnswer(), answer: {lotItemId: LOT_ITEM, correct: true}},
        ],
      },
    ],
    [
      'a question ID that is not a Mongo ID',
      {answers: [solAnswer('not-an-id')]},
    ],
    [
      'an unsupported question type',
      {answers: [{...solAnswer(), questionType: 'SOMETHING_ELSE'}]},
    ],
    [
      'a lot item ID that is not a Mongo ID',
      {answers: [{...solAnswer(), answer: {lotItemId: 'x'}}]},
    ],
    [
      'an over-long descriptive answer',
      {
        answers: [
          {
            questionId: Q1,
            questionType: 'DESCRIPTIVE',
            answer: {answerText: 'a'.repeat(20001)},
          },
        ],
      },
    ],
    [
      'too many answers',
      {answers: Array.from({length: 501}, () => solAnswer())},
    ],
    ['an invalid cohort ID', {answers: [solAnswer()], cohortId: 'x'}],
  ])('rejects %s', async (_label, body) => {
    const res = await request(app).post(saveUrl).send(body);
    expect(res.status).toBe(400);
    expect(attemptService.save).not.toHaveBeenCalled();
  });
});

describe('POST submit', () => {
  it('accepts the body the frontend sends', async () => {
    const res = await request(app)
      .post(submitUrl)
      .send({
        answers: [solAnswer(), natAnswer()],
        isSkipped: false,
        courseId: COURSE_ID,
        courseVersionId: VERSION_ID,
        cohortId: '',
        moduleId: '',
        sectionId: '',
      });
    expect(res.status).toBe(200);
    expect(attemptService.submit).toHaveBeenCalledOnce();
    const args = attemptService.submit.mock.calls[0] as any[];
    expect(args[3]).toHaveLength(2); // answers
    expect(args[5]).toBe(COURSE_ID);
  });

  it('accepts a skip, with or without answers', async () => {
    // A skip has no grading result, so the service returns null (204).
    attemptService.submit.mockResolvedValue(null);
    let res = await request(app)
      .post(submitUrl)
      .send({answers: [], isSkipped: true});
    expect(res.status).toBe(204);
    res = await request(app).post(submitUrl).send({isSkipped: true});
    expect(res.status).toBe(204);
    expect(attemptService.submit).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['missing answers when not skipping', {isSkipped: false}],
    ['an empty body', {}],
    ['an invalid course ID', {answers: [solAnswer()], courseId: 'x'}],
    ['a non-boolean isSkipped', {answers: [solAnswer()], isSkipped: 'yes'}],
    [
      'an unknown top-level property',
      {answers: [solAnswer()], userId: USER_ID},
    ],
    ['an invalid answer', {answers: [solAnswer('bad')]}],
  ])('rejects %s', async (_label, body) => {
    const res = await request(app).post(submitUrl).send(body);
    expect(res.status).toBe(400);
    expect(attemptService.submit).not.toHaveBeenCalled();
  });
});

describe('POST start attempt', () => {
  it('accepts the body the frontend sends', async () => {
    const res = await request(app).post(startUrl).send({cohortId: ''});
    expect(res.status).toBe(200);
    expect(attemptService.attempt).toHaveBeenCalledWith(USER_ID, QUIZ_ID, '');
  });

  it('accepts a cohort ID and an empty body', async () => {
    let res = await request(app).post(startUrl).send({cohortId: COURSE_ID});
    expect(res.status).toBe(200);
    expect(attemptService.attempt).toHaveBeenLastCalledWith(
      USER_ID,
      QUIZ_ID,
      COURSE_ID,
    );
    res = await request(app).post(startUrl);
    expect(res.status).toBe(200);
  });

  it.each([
    ['an invalid cohort ID', {cohortId: 'x'}],
    ['an unknown property', {cohortId: '', userId: USER_ID}],
  ])('rejects %s', async (_label, body) => {
    const res = await request(app).post(startUrl).send(body);
    expect(res.status).toBe(400);
    expect(attemptService.attempt).not.toHaveBeenCalled();
  });
});
