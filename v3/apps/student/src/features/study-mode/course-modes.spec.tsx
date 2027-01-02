import { screen, waitFor, within } from '@testing-library/react';

import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession, signInStudent } from '@/test/session';

import type { ModeNode } from './study-mode';

vi.mock('@/lib/firebase', () =>
  import('@/test/session').then((m) => m.firebaseModule),
);
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig<object>()),
  ...(await import('@/test/session')).firebaseAuthFns,
}));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const enrollment = fixtures.enrollments.enrollments[0];
const [firstModule] = fixtures.courseVersion.modules;
const firstSection = firstModule.sections[0];
const CONSENT =
  '/api/users/enrollments/courses/{courseId}/versions/{versionId}/ethics-consent';
const VERSION = '/api/courses/versions/{versionId}';
const SECTION_ITEMS =
  '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items';
const CURRENT_PATH =
  '/api/users/progress/courses/{courseId}/versions/{versionId}/current-path';
const PERCENTAGE =
  '/api/users/progress/courses/{courseId}/versions/{versionId}/percentage';
const ITEM =
  '/api/courses/{courseId}/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/item/{itemId}';
const PROGRESS_WRITES = /\/(start|stop)$|watchtime\/upsert/;

const STUDY_ONLY = { studyModeEnabled: true, strictModeEnabled: false };
const STRICT_ONLY = { studyModeEnabled: false, strictModeEnabled: true };
const lesson = (
  id: string,
  order: string,
  type: string,
  modes: ModeNode = {},
) => ({
  _id: `item-${id}`,
  type,
  order: `0|${order}`,
  isHidden: null,
  name: `Lesson ${id}`,
  isCompleted: false,
  ...modes,
});
/** 8 lessons in both modes' reach: b and e study-only, d strict-only; plus one saved in neither mode. */
const items = [
  lesson('a', 'a', 'BLOG'),
  lesson('b', 'b', 'VIDEO', STUDY_ONLY),
  lesson('c', 'c', 'BLOG'),
  lesson('d', 'd', 'QUIZ', STRICT_ONLY),
  lesson('e', 'e', 'BLOG', STUDY_ONLY),
  lesson('f', 'f', 'VIDEO'),
  lesson('g', 'g', 'BLOG'),
  lesson('h', 'h', 'VIDEO'),
  lesson('x', 'x', 'BLOG', {
    studyModeEnabled: false,
    strictModeEnabled: false,
  }),
];
const byId = (id: string) => items.find((i) => i._id === `item-${id}`)!;

/** The course above in its first section (other sections empty), with `courseMode` and the saved position at `current`. */
function course({
  courseMode,
  current = 'a',
}: { courseMode?: 'both' | 'strict' | 'study'; current?: string } = {}) {
  const version = {
    ...fixtures.courseVersion,
    courseMode,
    totalItems: 6,
    itemCounts: { BLOG: 3, VIDEO: 2, QUIZ: 1 },
  };
  const at = byId(current);
  const fallback = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(
    async (
      p: string,
      opts?: { params?: { path?: Record<string, string> } },
      ...rest: unknown[]
    ) => {
      if (p === CONSENT) return ok({ signed: true });
      if (p === VERSION) return ok(version);
      if (p === PERCENTAGE)
        return ok({
          completed: false,
          percentCompleted: 0,
          totalItems: 6,
          completedItems: 0,
        });
      if (p === SECTION_ITEMS)
        return ok(
          opts?.params?.path?.sectionId === firstSection.sectionId ? items : [],
        );
      if (p === CURRENT_PATH)
        return ok({
          module: { id: firstModule.moduleId, name: firstModule.name },
          section: { id: firstSection.sectionId, name: firstSection.name },
          item: { id: at._id, name: at.name, type: at.type },
        });
      if (p === ITEM) {
        const id = opts?.params?.path?.itemId;
        const it = items.find((i) => i._id === id) ?? at;
        const studyAllowed =
          courseMode === 'study' ||
          (courseMode !== 'strict' && it.studyModeEnabled !== false);
        const strictEnabled =
          courseMode === 'strict' ||
          (courseMode !== 'study' && it.strictModeEnabled !== false);
        return ok({
          item: {
            ...fixtures.itemBlog.item,
            _id: it._id,
            name: it.name,
            isAlreadyWatched: !strictEnabled,
            studyMode: {
              allowed: studyAllowed,
              source: courseMode && courseMode !== 'both' ? 'course' : 'item',
            },
            strictMode: {
              enabled: strictEnabled,
              source: courseMode && courseMode !== 'both' ? 'course' : 'item',
            },
          },
        });
      }
      return fallback(p, opts, ...rest);
    },
  );
}

const coursePage = `/courses/${enrollment.courseId}/${enrollment.courseVersionId}`;
const lessonUrl = (id: string, track: 'blue' | 'green') =>
  `/learn/${enrollment.courseId}/${enrollment.courseVersionId}/${firstModule.moduleId}/${firstSection.sectionId}/item-${id}?track=${track}`;
const chooseTrack = (track: 'blue' | 'green') =>
  localStorage.setItem(`vibe:track:${enrollment.courseVersionId}`, track);
const progressWrites = () =>
  api.POST.mock.calls.filter(([p]) => PROGRESS_WRITES.test(p));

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

async function syllabus() {
  const heading = await screen.findByRole('heading', { name: 'Syllabus' });
  return heading.closest('section')!;
}

beforeEach(() => {
  resetSession();
  signInStudent();
  setPrimaryTouch(false);
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
});

describe('mode picker only when the course offers both modes', () => {
  it('a both-modes course shows the picker', async () => {
    course({ courseMode: 'both' });
    renderApp(coursePage);
    expect(
      await screen.findByRole('tablist', { name: 'Mode' }),
    ).toBeInTheDocument();
  });

  it('a strict-only course has no picker and opens in strict mode, even after choosing study mode', async () => {
    course({ courseMode: 'strict' });
    chooseTrack('blue');
    renderApp(coursePage);
    expect(
      await screen.findByText('This course is strict mode only'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('tablist', { name: 'Mode' }),
    ).not.toBeInTheDocument();
    const links = await screen.findAllByRole('link', {
      name: /Start course|Continue where you left off/,
    });
    expect(links[0].getAttribute('href')).toContain('track=green');
  });

  it('a ?track=blue link to a strict-only course opens the lesson in strict mode', async () => {
    course({ courseMode: 'strict' });
    const { router } = renderApp(lessonUrl('a', 'blue'));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ track: 'green' }),
    );
    await waitFor(() =>
      expect(screen.getByText('Strict mode')).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Switch to study mode/)).not.toBeInTheDocument();
    // No study read was made for the other mode.
    const queries = api.GET.mock.calls
      .filter(([p]) => p === ITEM)
      .map(
        ([, o]) =>
          (o as { params: { query?: { mode?: string } } }).params.query,
      );
    expect(queries.some((q) => q?.mode === 'study')).toBe(false);
  });

  it('a study-only course on a phone opens lessons in study mode, without “continue on a computer”', async () => {
    setPrimaryTouch(true);
    course({ courseMode: 'study' });
    const { router } = renderApp(lessonUrl('a', 'green'));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ track: 'blue' }),
    );
    expect(
      await screen.findByRole('heading', { name: byId('a').name }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Continue on a computer' }),
    ).not.toBeInTheDocument();
    expect(progressWrites()).toEqual([]);
  });
});

describe('lessons outside the current mode', () => {
  it('strict mode lists a study-only lesson with a badge linking to study mode, and hides no-mode lessons', async () => {
    course({ courseMode: 'both' });
    chooseTrack('green');
    renderApp(coursePage);
    const outline = await syllabus();
    const row = await within(outline).findByRole('link', {
      name: new RegExp(byId('b').name),
    });
    expect(within(row).getByText('Study mode only')).toBeInTheDocument();
    expect(row.getAttribute('href')).toContain('track=blue');
    expect(within(outline).queryByText(byId('x').name)).not.toBeInTheDocument();
    const strictOnly = within(outline).getByRole('link', {
      name: new RegExp(byId('d').name),
    });
    expect(within(strictOnly).queryByText(/mode only/)).not.toBeInTheDocument();
  });

  it('study mode marks strict-only lessons, quizzes included, and links them to strict mode', async () => {
    course({ courseMode: 'both' });
    chooseTrack('blue');
    renderApp(coursePage);
    const outline = await syllabus();
    const row = await within(outline).findByRole('link', {
      name: new RegExp(byId('d').name),
    });
    expect(within(row).getByText('Strict mode only')).toBeInTheDocument();
    expect(row.getAttribute('href')).toContain('track=green');
  });

  it('counts per mode: 6 lessons in strict mode, 7 in study mode', async () => {
    course({ courseMode: 'both' });
    chooseTrack('green');
    const { unmount } = renderApp(coursePage);
    expect(
      await within(await syllabus()).findByText(/· 6 lessons/),
    ).toBeInTheDocument();
    unmount();
    chooseTrack('blue');
    renderApp(coursePage);
    expect(
      await within(await syllabus()).findByText(/· 7 lessons/),
    ).toBeInTheDocument();
  });

  it('Continue skips a lesson the current mode doesn’t offer', async () => {
    course({ courseMode: 'both', current: 'd' });
    chooseTrack('blue');
    renderApp(coursePage);
    const links = await screen.findAllByRole('link', {
      name: /Study where you left off/,
    });
    await waitFor(() =>
      expect(links[0].getAttribute('href')).toContain(`/item-e?track=blue`),
    );
  });

  it('strict Continue skips a study-only lesson', async () => {
    course({ courseMode: 'both', current: 'b' });
    chooseTrack('green');
    renderApp(coursePage);
    await waitFor(async () => {
      const links = screen.getAllByRole('link', {
        name: /Start course|Continue where you left off/,
      });
      expect(links[0].getAttribute('href')).toContain(`/item-c?track=green`);
    });
  });

  it('a strict link to a study-only lesson shows a short notice with one button and starts no tracking', async () => {
    course({ courseMode: 'both' });
    renderApp(lessonUrl('b', 'green'));
    const heading = await screen.findByRole('heading', {
      name: 'This lesson is in study mode',
    });
    const notice = heading.closest('main')!;
    const buttons = within(notice).getAllByRole('link');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('Open in study mode');
    expect(buttons[0].getAttribute('href')).toContain(`/item-b?track=blue`);
    await new Promise((r) => setTimeout(r, 50));
    expect(progressWrites()).toEqual([]);
  });

  it('study Next skips to the first later lesson available in study mode', async () => {
    course({ courseMode: 'both' });
    renderApp(lessonUrl('c', 'blue'));
    const next = await screen.findByRole('link', { name: /next/i });
    await waitFor(() =>
      expect(next.getAttribute('href')).toContain(`/item-e?track=blue`),
    );
    const previous = screen.getByRole('link', { name: /previous/i });
    expect(previous.getAttribute('href')).toContain(`/item-b?track=blue`);
  });
});
