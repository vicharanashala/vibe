import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { api, ok, resetSession } from '@/test/session';
import {
  FEEDBACK as loc,
  RESULTS_QUIZ_ID,
  signInAdmin,
  studioGet,
} from '@/test/studio';

vi.mock('@/lib/firebase', () =>
  import('@/test/session').then((m) => m.firebaseModule),
);
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig<object>()),
  ...(await import('@/test/session')).firebaseAuthFns,
}));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const SUBMISSIONS = '/api/quizzes/quiz/{quizId}/submissions';
const ATTEMPT = '/api/quizzes/quiz/{quizId}/attempts/{attemptId}';
const REGRADE = '/api/quizzes/quiz/{quizId}/submission/{submissionId}/regrade';
const resultsUrl = `/admin/courses/${loc.courseId}/${loc.versionId}/lesson?module=${loc.moduleId}&section=${loc.sectionId}&item=${RESULTS_QUIZ_ID}`;

const id = (n: number) => String(n).padStart(24, '0');
const CHOICE = id(1);
const ESSAY = id(2);
const ESSAY_2 = id(3);
/** An essay from another of the quiz's banks, so not in the editor's list. */
const OTHER_BANK_ESSAY = id(4);
const WAITING_TEXT =
  'Your answer has been recorded and will be reviewed by an instructor.';

const essay = (_id: string, text: string, points: number) => ({
  _id,
  type: 'DESCRIPTIVE',
  text,
  points,
  solutionText: `Model answer for ${text}`,
});
const QUESTIONS = [
  {
    _id: CHOICE,
    type: 'SELECT_ONE_IN_LOT',
    text: 'Pick one',
    points: 2,
    correctLotItem: { text: 'A', explaination: ' ' },
    incorrectLotItems: [{ text: 'B', explaination: ' ' }],
  },
  essay(ESSAY, 'Explain hashing', 5),
  essay(ESSAY_2, 'Explain sorting', 3),
  essay(OTHER_BANK_ESSAY, 'Explain graphs', 4),
];

const waiting = (questionId: string) => ({
  questionId,
  status: 'PENDING',
  score: 0,
  answerFeedback: WAITING_TEXT,
});
const choice = {
  questionId: CHOICE,
  status: 'CORRECT',
  score: 2,
  answerFeedback: 'Correct answer!',
};
const submission = (
  n: number,
  firstName: string,
  gradingResult: Record<string, unknown>,
) => ({
  _id: id(100 + n),
  attemptId: id(200 + n),
  userId: id(300 + n),
  submittedAt: '2026-12-20T10:00:00Z',
  gradingResult,
  userInfo: { firstName, lastName: 'Test', email: `${n}@vibe.local` },
});
const essayOnly = () =>
  submission(1, 'Asha', {
    gradingStatus: 'PENDING',
    pendingReview: true,
    totalScore: 0,
    totalMaxScore: 0,
    overallFeedback: [waiting(ESSAY)],
  });
const mixed = () =>
  submission(2, 'Bilal', {
    gradingStatus: 'PASSED',
    pendingReview: true,
    totalScore: 2,
    totalMaxScore: 2,
    overallFeedback: [waiting(ESSAY_2), choice, waiting(ESSAY)],
  });
const marked = () =>
  submission(3, 'Chen', {
    gradingStatus: 'PASSED',
    pendingReview: false,
    totalScore: 6,
    totalMaxScore: 7,
    overallFeedback: [
      choice,
      {
        questionId: ESSAY,
        status: 'PARTIAL',
        score: 4,
        answerFeedback: 'Nearly there',
      },
    ],
  });

type Call = {
  params?: { path?: Record<string, string>; query?: Record<string, unknown> };
  body?: Record<string, unknown>;
};

/** Just enough of the backend for marking: the filter, answers and regrade. */
function serve(
  submissions: ReturnType<typeof submission>[],
  answers: Record<string, string>,
) {
  api.GET.mockImplementation(async (path: string, opts?: Call) => {
    const p = opts?.params?.path ?? {};
    const q = opts?.params?.query ?? {};
    if (path === SUBMISSIONS) {
      const data = submissions.filter(
        (s) =>
          (q.pendingReview !== 'true' ||
            s.gradingResult.pendingReview === true) &&
          (!q.gradeStatus || s.gradingResult.gradingStatus === q.gradeStatus),
      );
      return ok({
        data,
        totalCount: data.length,
        currentPage: 1,
        totalPages: data.length ? 1 : 0,
      });
    }
    if (path === ATTEMPT)
      return ok({
        _id: p.attemptId,
        answers: [
          {
            questionId: CHOICE,
            questionType: 'SELECT_ONE_IN_LOT',
            answer: { lotItemId: id(9) },
          },
          ...Object.entries(answers).map(([questionId, answerText]) => ({
            questionId,
            questionType: 'DESCRIPTIVE',
            answer: { answerText },
          })),
        ],
      });
    if (path === '/api/quizzes/question-bank/{questionBankId}')
      return ok({ questions: [CHOICE, ESSAY, ESSAY_2] });
    if (path === '/api/quizzes/questions/{questionId}')
      return ok(QUESTIONS.find((x) => x._id === p.questionId));
    return studioGet(path, opts as never);
  });
  api.POST.mockImplementation(async (path: string, opts?: Call) => {
    if (path === REGRADE) {
      const s = submissions.find(
        (x) => x._id === opts?.params?.path?.submissionId,
      )!;
      s.gradingResult = {
        ...s.gradingResult,
        ...opts?.body,
        pendingReview: false,
      };
    }
    return ok(undefined);
  });
}

async function openAttempts(user: ReturnType<typeof userEvent.setup>) {
  renderApp(resultsUrl);
  await user.click(await screen.findByRole('tab', { name: 'Results' }));
  await user.click(await screen.findByRole('tab', { name: /^Attempts/ }));
  await screen.findByRole('table');
}
const rows = () =>
  within(screen.getByRole('table')).getAllByRole('button', {
    name: /view answers/,
  });
async function openAttempt(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp,
) {
  await user.click(
    within(screen.getByRole('table')).getByRole('button', { name }),
  );
  return within(await screen.findByRole('dialog'));
}
/** The card for one question in the open sheet. */
const question = (sheet: ReturnType<typeof within>, text: string) =>
  within(sheet.getByText(text).closest('li')!);
const regrades = () => api.POST.mock.calls.filter(([path]) => path === REGRADE);

beforeEach(() => {
  resetSession();
  signInAdmin();
});

describe('attempts waiting for review', () => {
  it('filters the list to them, and says what each row is waiting for', async () => {
    const user = userEvent.setup();
    serve([essayOnly(), mixed(), marked()], {});
    await openAttempts(user);
    expect(rows()).toHaveLength(3);
    // No score yet, rather than 0%.
    expect(
      within(screen.getByRole('table')).getByRole('button', {
        name: 'Asha Test, to review: view answers',
      }),
    ).toHaveTextContent('Not marked yet');

    await user.click(screen.getByRole('tab', { name: 'To review 2' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(api.GET).toHaveBeenCalledWith(
      SUBMISSIONS,
      expect.objectContaining({
        params: expect.objectContaining({
          query: expect.objectContaining({ pendingReview: 'true' }),
        }),
      }),
    );
    expect(
      within(screen.getByRole('table')).getByRole('button', {
        name: 'Bilal Test, 100%, passed, to review: view answers',
      }),
    ).toBeInTheDocument();

    // The other filters don't ask for it.
    await user.click(screen.getByRole('tab', { name: 'Passed' }));
    await waitFor(() =>
      expect(rows().map((r) => r.getAttribute('aria-label'))).toEqual([
        expect.stringContaining('Bilal'),
        expect.stringContaining('Chen'),
      ]),
    );
  });

  it('leaves unmarked attempts out of the score distribution', async () => {
    const user = userEvent.setup();
    serve([essayOnly(), marked()], {});
    renderApp(resultsUrl);
    await user.click(await screen.findByRole('tab', { name: 'Results' }));
    expect(
      await screen.findByLabelText('0–9%: 0 attempts'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('80–89%: 1 attempt')).toBeInTheDocument();
  });
});

describe('marking written answers', () => {
  it('shows the answer, saves the score, feedback and result, and clears it from the list', async () => {
    const user = userEvent.setup();
    serve([essayOnly()], { [ESSAY]: 'A key maps\nto a bucket.' });
    await openAttempts(user);
    await user.click(screen.getByRole('tab', { name: 'To review 1' }));
    const sheet = await openAttempt(user, /Asha/);

    expect(await sheet.findByText(/A key maps\s+to a bucket\./)).toBeVisible();
    expect(sheet.getByText('Model answer for Explain hashing')).toBeVisible();
    expect(sheet.getByText('Waiting for review')).toBeVisible();
    expect(sheet.queryByText('Incorrect')).not.toBeInTheDocument();
    // The "will be reviewed" note isn't offered back as feedback.
    expect(sheet.getByLabelText(/Feedback/)).toHaveValue('');
    expect(sheet.getByRole('button', { name: 'Save marks' })).toBeDisabled();

    await user.type(sheet.getByLabelText('Score'), '4');
    await user.type(sheet.getByLabelText(/Feedback/), 'Clear explanation.');
    // 4 of 5 is over the pass mark.
    expect(sheet.getByText(/^4 of 5 points \(80%\)/)).toBeVisible();
    expect(sheet.getByRole('radio', { name: 'Passed' })).toBeChecked();
    await user.click(sheet.getByRole('button', { name: 'Save marks' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(regrades()).toEqual([
      [
        REGRADE,
        {
          params: {
            path: { quizId: RESULTS_QUIZ_ID, submissionId: id(101) },
          },
          body: {
            totalScore: 4,
            totalMaxScore: 5,
            gradingStatus: 'PASSED',
            overallFeedback: [
              {
                questionId: ESSAY,
                status: 'PARTIAL',
                score: 4,
                answerFeedback: 'Clear explanation.',
              },
            ],
          },
        },
      ],
    ]);
    expect(
      await screen.findByText('No attempts are waiting for review.'),
    ).toBeVisible();
  });

  it('needs every written answer scored, keeps the other questions, and lets the teacher overrule the pass mark', async () => {
    const user = userEvent.setup();
    serve([mixed()], { [ESSAY]: 'First', [ESSAY_2]: '' });
    await openAttempts(user);
    const sheet = await openAttempt(user, /Bilal/);
    const save = () => sheet.getByRole('button', { name: 'Save marks' });

    const hashing = question(sheet, 'Explain hashing');
    const sorting = question(sheet, 'Explain sorting');
    await user.type(await hashing.findByLabelText('Score'), '5');
    expect(sorting.getByText('Nothing was written.')).toBeVisible();
    expect(save()).toBeDisabled();

    await user.type(sorting.getByLabelText('Score'), '9');
    expect(sorting.getByText('Enter a score from 0 to 3.')).toBeVisible();
    expect(save()).toBeDisabled();
    await user.clear(sorting.getByLabelText('Score'));
    await user.type(sorting.getByLabelText('Score'), '0');

    // 2 + 5 + 0 of 2 + 5 + 3.
    expect(sheet.getByText(/^7 of 10 points \(70%\)/)).toBeVisible();
    await user.click(sheet.getByRole('radio', { name: 'Failed' }));
    await user.click(save());
    await waitFor(() => expect(regrades()).toHaveLength(1));
    expect(regrades()[0][1].body).toEqual({
      totalScore: 7,
      totalMaxScore: 10,
      gradingStatus: 'FAILED',
      overallFeedback: [
        { questionId: ESSAY_2, status: 'INCORRECT', score: 0 },
        choice,
        { questionId: ESSAY, status: 'CORRECT', score: 5 },
      ],
    });
  });

  it('changes an earlier mark without counting its points twice', async () => {
    const user = userEvent.setup();
    serve([marked()], { [ESSAY]: 'Second thoughts' });
    await openAttempts(user);
    const sheet = await openAttempt(user, /Chen/);
    const score = await sheet.findByLabelText('Score');
    expect(score).toHaveValue(4);
    expect(sheet.getByLabelText(/Feedback/)).toHaveValue('Nearly there');

    await user.clear(score);
    await user.type(score, '1');
    // The result stays as the teacher left it until they change it.
    expect(sheet.getByText(/^3 of 7 points/)).toBeVisible();
    expect(sheet.getByRole('radio', { name: 'Passed' })).toBeChecked();
    await user.click(sheet.getByRole('button', { name: 'Save marks' }));
    await waitFor(() => expect(regrades()).toHaveLength(1));
    expect(regrades()[0][1].body).toMatchObject({
      totalScore: 3,
      totalMaxScore: 7,
      gradingStatus: 'PASSED',
    });
  });

  it('marks a question from another of the quiz’s banks out of its own points', async () => {
    const user = userEvent.setup();
    const attempt = essayOnly();
    attempt.gradingResult.overallFeedback = [waiting(OTHER_BANK_ESSAY)];
    serve([attempt], { [OTHER_BANK_ESSAY]: 'Nodes and edges' });
    await openAttempts(user);
    const sheet = await openAttempt(user, /Asha/);
    expect(await sheet.findByText('Explain graphs')).toBeVisible();
    expect(await sheet.findByText('Nodes and edges')).toBeVisible();
    expect(sheet.getByText('out of 4')).toBeVisible();
  });

  it('keeps what was typed when saving fails, and says why', async () => {
    const user = userEvent.setup();
    serve([essayOnly()], { [ESSAY]: 'An answer' });
    api.POST.mockResolvedValue({
      error: {
        message: 'You do not have permission to regrade quiz submissions',
      },
      response: new Response(null, { status: 403 }),
    });
    await openAttempts(user);
    const sheet = await openAttempt(user, /Asha/);
    await user.type(await sheet.findByLabelText('Score'), '3');
    await user.type(sheet.getByLabelText(/Feedback/), 'Good start');
    await user.click(sheet.getByRole('button', { name: 'Save marks' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent(
      'You do not have permission to regrade quiz submissions',
    );
    expect(sheet.getByLabelText('Score')).toHaveValue(3);
    expect(sheet.getByLabelText(/Feedback/)).toHaveValue('Good start');
  });
});
