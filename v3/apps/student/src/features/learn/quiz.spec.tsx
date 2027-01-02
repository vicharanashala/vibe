import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { queryClient } from '@/lib/query-client';
import { api, fixtures, ok, PRACTICE_ID, resetSession, signInStudent } from '@/test/session';

import { toAnswers, toId, type QuizQuestion } from './quiz-api';

import lockedByModule from '@/test/fixtures/content-locked.json';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), ...(await import('@/test/session')).firebaseAuthFns }));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const enrollment = fixtures.enrollments.enrollments[0];
const quizPath = { ...fixtures.currentPath, item: { id: 'quiz-item', name: fixtures.itemQuiz.item.name, type: 'QUIZ' } };
const url = `/learn/${enrollment.courseId}/${enrollment.courseVersionId}/${quizPath.module.id}/${quizPath.section.id}/quiz-item?track=green`;
const ITEM = '/api/courses/{courseId}/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/item/{itemId}';
const SUBMIT = '/api/quizzes/{quizId}/attempt/{attemptId}/submit';
const CURRENT = '/api/users/progress/courses/{courseId}/versions/{versionId}/current-path';

const CORRECT = new Set(['O(1)', 'A hash map', 'Append to the end', 'Read by index']);
const ORDER = ['Hash map', 'Balanced binary search tree', 'Unsorted array'];

beforeEach(() => {
  resetSession();
  signInStudent();
  let submitted = false;
  const post = api.POST.getMockImplementation()!;
  api.POST.mockImplementation(async (p: string, ...rest: unknown[]) => {
    if (p === SUBMIT) submitted = true;
    return post(p, ...rest);
  });
  const get = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
    if (p === '/api/users/enrollments/courses/{courseId}/versions/{versionId}/ethics-consent') return ok({ signed: true });
    if (p === ITEM) return ok({ item: { ...fixtures.itemQuiz.item, isAlreadyWatched: false } });
    if (p === CURRENT) return ok(submitted ? { ...quizPath, item: { id: 'after-quiz', name: 'Hash tables explained', type: 'VIDEO' } } : quizPath);
    return get(p, ...rest);
  });
});

/** Answers whatever question is showing, the way a student would (number keys for choices). */
async function answerCurrent(user: ReturnType<typeof userEvent.setup>) {
  const item = document.querySelector<HTMLElement>('[data-slot=questionnaire-item]:not([hidden])')!;
  const text = item.querySelector('legend')!.textContent ?? '';
  const choices = [...item.querySelectorAll('[data-slot=questionnaire-choice]')];
  if (choices.length) {
    for (const [i, c] of choices.entries()) {
      const label = c.querySelector('[data-slot=questionnaire-choice-label]')?.textContent?.trim() ?? '';
      if (CORRECT.has(label)) {
        item.querySelector<HTMLInputElement>('[data-slot=questionnaire-choice-input]')!.focus();
        await user.keyboard(String(i + 1));
      }
    }
  } else if (/last element/.test(text)) {
    await user.type(within(item).getByRole('spinbutton'), '7');
  } else {
    for (const [target, name] of ORDER.entries()) {
      let rows = [...item.querySelectorAll('ol li span.flex-1')].map((n) => n.textContent);
      while (rows.indexOf(name) > target) {
        await user.click(within(item).getByRole('button', { name: `Move “${name}” up` }));
        rows = [...item.querySelectorAll('ol li span.flex-1')].map((n) => n.textContent);
      }
    }
  }
  return text;
}

describe('green-track quiz', () => {
  it('shows the quiz rules before starting', async () => {
    renderApp(url);
    expect(await screen.findByRole('heading', { name: fixtures.itemQuiz.item.name })).toBeInTheDocument();
    expect(screen.getByText('Pass mark 60%')).toBeInTheDocument();
    expect(screen.getByText('Unlimited attempts')).toBeInTheDocument();
    expect(screen.getByText(/to pick an answer/)).toBeInTheDocument();
  });

  it('runs an attempt with keyboard shortcuts, submits answers in the backend’s format, and continues on pass', async () => {
    const user = userEvent.setup();
    const { router } = renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;

    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));

    await waitFor(() => expect(api.POST).toHaveBeenCalledWith(SUBMIT, expect.anything()));
    const [, request] = api.POST.mock.calls.find(([p]) => p === SUBMIT)!;
    expect(request.params.path).toEqual({ quizId: 'quiz-item', attemptId: fixtures.quizAttempt.attemptId });
    expect(request.body).toMatchObject({ courseId: enrollment.courseId, courseVersionId: enrollment.courseVersionId, watchItemId: 'watch-1' });
    const types = request.body.answers.map((a: { questionType: string }) => a.questionType).sort();
    expect(types).toEqual(['NUMERIC_ANSWER_TYPE', 'ORDER_THE_LOTS', 'SELECT_MANY_IN_LOT', 'SELECT_ONE_IN_LOT', 'SELECT_ONE_IN_LOT']);
    for (const a of request.body.answers) expect(a.questionId).toMatch(/^[0-9a-f]{24}$/);

    expect(await screen.findByRole('heading', { name: 'Quiz passed' })).toBeInTheDocument();
    expect(screen.getByText(/You scored/)).toHaveTextContent('80%');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname.endsWith('/after-quiz')).toBe(true));
  });

  it('continues in course order after retaking a passed quiz', async () => {
    const list = (id: string, order: string) => ({ _id: id, type: 'BLOG', name: id, order, isCompleted: true });
    const get = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
      if (p === ITEM) return ok({ item: { ...fixtures.itemQuiz.item, isAlreadyWatched: true } });
      if (p === CURRENT) return ok({ ...quizPath, item: { id: 'last', name: 'Last', type: 'BLOG' } });
      if (p.endsWith('/sections/{sectionId}/items')) return ok([list('quiz-item', '1'), list('after-quiz', '2'), list('last', '3')]);
      return get(p, ...rest);
    });
    const user = userEvent.setup();
    const { router } = renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    await screen.findByRole('heading', { name: 'Quiz passed' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname.endsWith('/after-quiz')).toBe(true));
  });

  it('goes to the course page after passing the last quiz', async () => {
    const list = (id: string, order: string) => ({ _id: id, type: 'BLOG', name: id, order, isCompleted: true });
    const get = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
      if (p === ITEM) return ok({ item: { ...fixtures.itemQuiz.item, isAlreadyWatched: false } });
      // Finishing the course puts the saved place back on the first lesson.
      if (p === CURRENT && api.POST.mock.calls.some(([path]) => path === SUBMIT)) return ok({ ...quizPath, item: { id: 'first', name: 'First', type: 'BLOG' } });
      if (p.endsWith('/sections/{sectionId}/items')) {
        const { sectionId } = (rest[0] as { params: { path: { sectionId: string } } }).params.path;
        return ok(sectionId === quizPath.section.id ? [list('first', '1'), list('quiz-item', '2')] : []);
      }
      return get(p, ...rest);
    });
    const user = userEvent.setup();
    const { router } = renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    await screen.findByRole('heading', { name: 'Quiz passed' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/courses/${enrollment.courseId}/${enrollment.courseVersionId}`));
  });

  it('offers a retry when the attempt fails', async () => {
    api.POST.mockImplementation(async (p: string) =>
      p === SUBMIT
        ? ok({ ...fixtures.quizSubmit, gradingStatus: 'FAILED', totalScore: 2 })
        : p.endsWith('/start')
          ? ok({ watchItemId: 'watch-1' })
          : ok(fixtures.quizAttempt),
    );
    const user = userEvent.setup();
    renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByRole('heading', { name: 'Not passed yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry quiz/i })).toBeInTheDocument();
  });

  it('shows the locked screen when the quiz was locked before starting', async () => {
    api.POST.mockImplementation(async (p: string) =>
      p.endsWith('/start')
        ? { data: undefined, error: lockedByModule, response: new Response(null, { status: 403 }) }
        : ok(fixtures.quizAttempt),
    );
    const user = userEvent.setup();
    renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    expect(await screen.findByRole('heading', { name: 'Locked by your instructor' })).toBeInTheDocument();
    expect(api.POST.mock.calls.some(([p]) => p === '/api/quizzes/{quizId}/attempt')).toBe(false);
  });

  it('lets an attempt started before the lock finish, even when the lesson refetch is refused', async () => {
    const fallback = api.GET.getMockImplementation()!;
    let locked = false;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
      locked && p === ITEM && (rest[0] as { params: { path: { itemId: string } } }).params.path.itemId === quizPath.item.id
        ? { data: undefined, error: lockedByModule, response: new Response(null, { status: 403 }) }
        : fallback(p, ...rest),
    );
    const user = userEvent.setup();
    const { router } = renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    locked = true;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(await screen.findByRole('heading', { name: 'Quiz passed' })).toBeInTheDocument();

    // Continue refreshes the lesson, which is now refused; the result stays until we move on.
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(router.state.location.pathname.endsWith('/after-quiz')).toBe(true));
    expect(screen.queryByRole('heading', { name: 'Locked by your instructor' })).not.toBeInTheDocument();
  });
});

/** What the backend returns when the first question is a written answer, or (`only`) every question is. */
function withWrittenAnswer(only: boolean) {
  const { overallFeedback, ...rest } = fixtures.quizSubmit;
  const unmarked = { status: 'PENDING', score: 0, answerFeedback: 'Recorded.' };
  return {
    ...rest,
    ...(only ? { totalScore: 0, totalMaxScore: 0, gradingStatus: 'PENDING' } : {}),
    overallFeedback: overallFeedback.map((f, i) => (only || i === 0 ? { ...f, ...unmarked } : f)),
  };
}

describe('written answers waiting for an instructor', () => {
  async function submitQuiz(result: object) {
    const post = api.POST.getMockImplementation()!;
    api.POST.mockImplementation(async (p: string, ...rest: unknown[]) => (p === SUBMIT ? ok(result) : post(p, ...rest)));
    const user = userEvent.setup();
    renderApp(url);
    await user.click(await screen.findByRole('button', { name: 'Start quiz' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
  }

  it('marks a written answer as awaiting review, not incorrect', async () => {
    await submitQuiz(withWrittenAnswer(false));
    expect(await screen.findByRole('heading', { name: 'Quiz passed' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Your answers' })).getAllByText('Awaiting review')).toHaveLength(1);
  });

  it('does not ask the student to retry a quiz that is waiting for review', async () => {
    await submitQuiz(withWrittenAnswer(true));
    expect(await screen.findByRole('heading', { name: 'Submitted for review' })).toBeInTheDocument();
    expect(screen.queryByText('Incorrect')).not.toBeInTheDocument();
    expect(screen.queryByText('Try again')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry quiz/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to course' })).toBeInTheDocument();
  });
});

describe('practice quiz in study mode', () => {
  const blueUrl = url.replace('track=green', 'track=blue');
  const PRACTICE = '/api/quizzes/{quizId}/practice';
  const PRACTICE_SUBMIT = '/api/quizzes/{quizId}/practice/{practiceId}/submit';
  const RESULTS = '/api/users/progress/courses/{courseId}/versions/{versionId}/study-quiz-results';
  const STRICT_WRITES = /\/attempt|\/(start|stop)$|watchtime\/upsert/;
  const strictWrites = () => api.POST.mock.calls.filter(([p]) => STRICT_WRITES.test(p));

  function setPrimaryTouch(touch: boolean) {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: touch && query === '(pointer: coarse)',
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
  }

  /** The quiz served with `details` changed, e.g. to hide answers. */
  function quizWith(details: Record<string, unknown>) {
    const get = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === ITEM ? ok({ item: { ...fixtures.itemQuiz.item, details: { ...fixtures.itemQuiz.item.details, ...details } } }) : get(p, ...rest),
    );
  }

  async function practise(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Start practice' }));
    const total = fixtures.quizAttempt.questionRenderViews.length;
    for (let i = 0; i < total; i++) {
      await screen.findByText(`Question ${i + 1} of ${total}`);
      await answerCurrent(user);
      if (i < total - 1) await user.click(screen.getByRole('button', { name: 'Next' }));
    }
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
  }

  beforeEach(() => {
    setPrimaryTouch(false);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => Promise.reject(new Error('camera should not be used'))) },
    });
  });

  it('practises on a phone: no proctoring, no camera, and it says practice doesn’t count', async () => {
    setPrimaryTouch(true);
    const user = userEvent.setup();
    renderApp(blueUrl);
    expect(await screen.findByText('Practice quiz')).toBeInTheDocument();
    expect(screen.getByText(/Practice doesn’t use your attempts and doesn’t count towards your strict progress or certificate/)).toBeInTheDocument();
    await practise(user);
    expect(api.POST).toHaveBeenCalledWith(PRACTICE, {
      params: { path: { quizId: 'quiz-item' } },
      body: { courseId: enrollment.courseId, versionId: enrollment.courseVersionId },
    });
    await waitFor(() => expect(api.POST.mock.calls.some(([p]) => p === PRACTICE_SUBMIT)).toBe(true));
    const [, request] = api.POST.mock.calls.find(([p]) => p === PRACTICE_SUBMIT)!;
    expect(request.params.path).toEqual({ quizId: 'quiz-item', practiceId: PRACTICE_ID });
    expect(await screen.findByRole('heading', { name: 'Practice passed' })).toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(strictWrites()).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'Continue on a computer' })).not.toBeInTheDocument();
  });

  it('practises even with no strict attempts left', async () => {
    quizWith({ maxAttempts: 1 });
    const post = api.POST.getMockImplementation()!;
    api.POST.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === '/api/quizzes/{quizId}/attempt' ? ok({ message: 'You have no attempts left for this quiz.' }) : post(p, ...rest),
    );
    const user = userEvent.setup();
    renderApp(blueUrl);
    await practise(user);
    expect(await screen.findByRole('heading', { name: 'Practice passed' })).toBeInTheDocument();
    expect(screen.queryByText(/no attempts left/)).not.toBeInTheDocument();
  });

  it('shows the score, every answer’s feedback and “Practise again” when the quiz shows them', async () => {
    const user = userEvent.setup();
    renderApp(blueUrl);
    await practise(user);
    expect(await screen.findByText(/You scored/)).toHaveTextContent('80%');
    const answers = screen.getByRole('list', { name: 'Your answers' });
    expect(within(answers).getAllByText(/Correct|Incorrect|Partly correct/).length).toBeGreaterThan(0);
    expect(within(answers).getByText(fixtures.quizSubmit.overallFeedback[0].answerFeedback)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Practise again/ }));
    expect(await screen.findByText(/Question 1 of/)).toBeInTheDocument();
    expect(api.POST.mock.calls.filter(([p]) => p === PRACTICE)).toHaveLength(2);
  });

  it('shows the score only, and “Practise again”, when the quiz hides answers', async () => {
    quizWith({ showCorrectAnswersAfterSubmission: false, showExplanationAfterSubmission: false });
    // What the backend's buildGradingResult returns with only showScoreAfterSubmission on.
    const { totalScore, totalMaxScore, gradingStatus } = fixtures.quizSubmit;
    const post = api.POST.getMockImplementation()!;
    api.POST.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === PRACTICE_SUBMIT ? ok({ totalScore, totalMaxScore, gradingStatus }) : post(p, ...rest),
    );
    const user = userEvent.setup();
    renderApp(blueUrl);
    await practise(user);
    expect(await screen.findByText(/You scored/)).toHaveTextContent('80%');
    const answers = screen.getByRole('list', { name: 'Your answers' });
    expect(within(answers).queryByText(/Correct|Incorrect/)).not.toBeInTheDocument();
    expect(within(answers).queryByText(fixtures.quizSubmit.overallFeedback[0].answerFeedback)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Practise again/ })).toBeInTheDocument();
  });

  it('says written answers are not graded in practice', async () => {
    const post = api.POST.getMockImplementation()!;
    // The backend leaves the status out when there was nothing it could grade.
    api.POST.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === PRACTICE_SUBMIT ? ok({ ...withWrittenAnswer(true), gradingStatus: undefined }) : post(p, ...rest),
    );
    const user = userEvent.setup();
    renderApp(blueUrl);
    await practise(user);
    expect(await screen.findByRole('heading', { name: 'Practice submitted' })).toBeInTheDocument();
    expect(screen.getAllByText('Not graded').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Incorrect|review/)).not.toBeInTheDocument();
  });

  it('after practice refreshes study progress only, never strict progress, the current lesson or strict quiz state', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const user = userEvent.setup();
    renderApp(blueUrl);
    await practise(user);
    await screen.findByRole('heading', { name: 'Practice passed' });
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey?: unknown[] })?.queryKey?.[0]);
    expect(keys).toEqual(expect.arrayContaining(['study-progress', 'study-quiz-results']));
    for (const strict of ['progress', 'section-items', 'enrollments', 'lesson']) expect(keys).not.toContain(strict);
    expect(strictWrites()).toEqual([]);
    invalidate.mockRestore();
  });

  it('strict mode after practice shows the full strict attempts and no practice score', async () => {
    quizWith({ maxAttempts: 3 });
    const get = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === RESULTS
        ? ok([{ quizId: 'quiz-item', submissions: 2, bestScore: 4, latestScore: 4, maxScore: 5, firstPracticedAt: '2026-12-30T10:00:00.000Z', lastPracticedAt: '2026-12-30T11:00:00.000Z' }])
        : get(p, ...rest),
    );
    const { unmount } = renderApp(blueUrl);
    expect(await screen.findByText('Practice best 4/5')).toBeInTheDocument();
    unmount();
    renderApp(url);
    expect(await screen.findByText('3 attempts')).toBeInTheDocument();
    expect(screen.queryByText(/Practice best/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Practice doesn’t use your attempts/)).not.toBeInTheDocument();
  });
});

describe('quiz helpers', () => {
  it('reads ObjectIds whether they arrive as strings or raw BSON buffers', () => {
    expect(toId('6ac67fb84ec7ef17228a744a')).toBe('6ac67fb84ec7ef17228a744a');
    expect(toId(fixtures.quizAttempt.questionRenderViews[0]._id)).toMatch(/^[0-9a-f]{24}$/);
  });

  it('turns questionnaire form data into the backend’s answer union', () => {
    const qs: QuizQuestion[] = [
      { id: 'a', type: 'SELECT_ONE_IN_LOT', text: '', options: [] },
      { id: 'b', type: 'SELECT_MANY_IN_LOT', text: '', options: [] },
      { id: 'c', type: 'NUMERIC_ANSWER_TYPE', text: '', options: [] },
      { id: 'd', type: 'ORDER_THE_LOTS', text: '', options: [] },
      { id: 'e', type: 'DESCRIPTIVE', text: '', options: [] },
    ];
    const form = new FormData();
    form.set('a', 'x1');
    form.append('b', 'y1');
    form.append('b', 'y2');
    form.set('c', '7');
    form.set('d:order', 'z3,z1,z2');
    form.set('e', 'because');
    expect(toAnswers(qs, form).map((a) => a.answer)).toEqual([
      { lotItemId: 'x1' },
      { lotItemIds: ['y1', 'y2'] },
      { value: 7 },
      { orders: [{ order: 1, lotItemId: 'z3' }, { order: 2, lotItemId: 'z1' }, { order: 3, lotItemId: 'z2' }] },
      { answerText: 'because' },
    ]);
  });
});
