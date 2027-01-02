import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { CourseVersion, SectionItem } from '@/features/courses/queries';
import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession, signInStudent } from '@/test/session';
import { studio } from '@/test/studio';

import { findNextLesson } from './next-lesson';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), ...(await import('@/test/session')).firebaseAuthFns }));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const item = (id: string, order: string, extra: Partial<SectionItem> = {}): SectionItem => ({
  _id: id,
  type: 'BLOG',
  name: `Lesson ${id}`,
  order,
  isCompleted: true,
  ...extra,
});

/** Module m1 has sections s1 (a, b, c) and s2 (d); module m2 has s3 (e). Listed out of order on purpose. */
function course(changes: Record<string, Partial<SectionItem>> = {}, courseMode?: CourseVersion['courseMode']) {
  const lists: Record<string, SectionItem[]> = {
    s1: [item('c', '3', changes.c), item('a', '1', changes.a), item('b', '2', changes.b)],
    s2: [item('d', '1', changes.d)],
    s3: [item('e', '1', changes.e)],
  };
  const version = {
    _id: 'v',
    courseId: 'course',
    version: '1',
    courseMode,
    modules: [
      { moduleId: 'm2', name: 'Two', order: '2', sections: [{ sectionId: 's3', name: 'S3', order: '1' }] },
      {
        moduleId: 'm1',
        name: 'One',
        order: '1',
        sections: [
          { sectionId: 's2', name: 'S2', order: '2' },
          { sectionId: 's1', name: 'S1', order: '1' },
        ],
      },
    ],
  } as CourseVersion;
  return { version, loadItems: async (_module: string, section: string) => lists[section] };
}

function after(
  itemId: string,
  place: [string, string],
  options: { changes?: Record<string, Partial<SectionItem>>; linear?: boolean; current?: string; courseMode?: CourseVersion['courseMode'] } = {},
) {
  return findNextLesson({
    ref: { courseId: 'course', versionId: 'v', moduleId: place[0], sectionId: place[1], itemId },
    linear: options.linear ?? true,
    currentItemId: options.current ?? 'e',
    ...course(options.changes, options.courseMode),
  }).then((next) => next && `${next.moduleId}/${next.sectionId}/${next.itemId}`);
}

describe('findNextLesson', () => {
  it('goes through a finished course in order, across sections and modules, then stops', async () => {
    expect(await after('a', ['m1', 's1'])).toBe('m1/s1/b');
    expect(await after('b', ['m1', 's1'])).toBe('m1/s1/c');
    expect(await after('c', ['m1', 's1'])).toBe('m1/s2/d');
    expect(await after('d', ['m1', 's2'])).toBe('m2/s3/e');
    expect(await after('e', ['m2', 's3'])).toBeNull();
  });

  it('skips hidden, instructor-locked and non-strict lessons', async () => {
    for (const change of [{ isHidden: true }, { isLocked: true }, { strictModeEnabled: false }])
      expect(await after('a', ['m1', 's1'], { changes: { b: change } })).toBe('m1/s1/c');
  });

  it('skips a study-only lesson: completing lesson 1 goes to lesson 3', async () => {
    const studyOnly = { studyModeEnabled: true, strictModeEnabled: false };
    expect(await after('a', ['m1', 's1'], { changes: { b: studyOnly } })).toBe('m1/s1/c');
  });

  it('follows the course mode over a lesson’s own setting', async () => {
    // A strict-only course ignores a study-only lesson's own setting.
    const studyOnly = { studyModeEnabled: true, strictModeEnabled: false };
    expect(await after('a', ['m1', 's1'], { changes: { b: studyOnly }, courseMode: 'strict' })).toBe('m1/s1/b');
    // A study-only course has no next strict lesson at all.
    expect(await after('a', ['m1', 's1'], { courseMode: 'study' })).toBeNull();
  });

  it('opens an unfinished lesson only when the course allows it', async () => {
    const changes = { b: { isCompleted: false } };
    expect(await after('a', ['m1', 's1'], { changes, linear: true })).toBe('m1/s1/c');
    expect(await after('a', ['m1', 's1'], { changes, linear: true, current: 'b' })).toBe('m1/s1/b');
    expect(await after('a', ['m1', 's1'], { changes, linear: false })).toBe('m1/s1/b');
  });
});

describe('Continue on a completed lesson', () => {
  const enrollment = fixtures.enrollments.enrollments[0];
  const path = fixtures.currentPath;
  const COURSE = '/api/courses/versions/{versionId}';
  const lesson = (id: string) =>
    `/learn/${enrollment.courseId}/${enrollment.courseVersionId}/${path.module.id}/${path.section.id}/${id}`;

  /** Lessons a, b, c, d in one section; the saved progress points at `current`. */
  function onCompleted(lessonItem: object, current: string, unfinished: string[] = []) {
    const version = structuredClone(fixtures.courseVersion) as unknown as CourseVersion;
    version.modules = version.modules.slice(0, 1);
    const base = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
      if (p.endsWith('/ethics-consent')) return ok({ signed: true });
      if (p.endsWith('/current-path')) return ok({ ...path, item: { id: current, name: current, type: 'BLOG' } });
      if (p.endsWith('/feedback/mine')) return ok({ feedback: null });
      if (p.endsWith('/item/{itemId}')) return ok({ item: { ...lessonItem, isAlreadyWatched: true } });
      if (p === COURSE) return ok(version);
      if (p.endsWith('/sections/{sectionId}/items'))
        return ok(['a', 'b', 'c', 'd'].map((id, i) => item(id, String(i), { isCompleted: !unfinished.includes(id) })));
      return base(p, ...rest);
    });
  }

  beforeEach(() => {
    resetSession();
    signInStudent();
  });

  async function pressContinue(id: string) {
    const user = userEvent.setup();
    const { router } = renderApp(`${lesson(id)}?track=green`);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    return router;
  }

  it.each([
    ['reading', () => fixtures.itemBlog.item],
    ['video', () => fixtures.itemVideo.item],
    ['feedback form', () => studio.feedbackItem.item],
  ])('opens the lesson right after a %s, not the last one', async (_type, lessonItem) => {
    onCompleted(lessonItem(), 'd');
    const router = await pressContinue('a');
    await waitFor(() => expect(router.state.location.pathname).toBe(lesson('b')));
  });

  it('goes to the course page from the last lesson, even if progress points at an earlier finished one', async () => {
    onCompleted(fixtures.itemBlog.item, 'b');
    const router = await pressContinue('d');
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/courses\//));
  });

  it('goes back from the last lesson to one still to be done', async () => {
    onCompleted(fixtures.itemBlog.item, 'b', ['b']);
    const router = await pressContinue('d');
    await waitFor(() => expect(router.state.location.pathname).toBe(lesson('b')));
  });
});
