import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession } from '@/test/session';
import { SAMPLE, signInAdmin } from '@/test/studio';

vi.mock('@/lib/firebase', () =>
  import('@/test/session').then((m) => m.firebaseModule),
);
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig<object>()),
  ...(await import('@/test/session')).firebaseAuthFns,
}));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const content = `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}?tab=content`;
const VERSION = '/api/courses/versions/{versionId}';
const ITEMS =
  '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items';
const MODULE_AVAILABILITY =
  '/api/courses/versions/{versionId}/modules/{moduleId}/availability';
const SECTION_AVAILABILITY =
  '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/availability';
const ITEM_AVAILABILITY =
  '/api/courses/versions/{versionId}/items/{itemId}/availability';
const COURSE_MODE = '/api/courses/versions/{versionId}/mode';

const [firstModule] = fixtures.courseVersion.modules;
const [firstSection] = firstModule.sections;
const [firstItem, secondItem] = fixtures.sectionItems;

type Node = {
  studyModeEnabled?: boolean | null;
  strictModeEnabled?: boolean | null;
};

function withGet(overrides: Record<string, unknown>) {
  const fallback = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
    p in overrides ? ok(overrides[p]) : fallback(p, ...rest),
  );
}

/** The version with the first module's (and optionally first section's) stored settings changed. */
function version({
  module,
  section,
  courseMode,
}: { module?: Node; section?: Node; courseMode?: string } = {}) {
  const v = structuredClone(
    fixtures.courseVersion,
  ) as typeof fixtures.courseVersion & { courseMode?: string };
  Object.assign(v.modules[0], module);
  Object.assign(v.modules[0].sections[0], section);
  if (courseMode) v.courseMode = courseMode;
  return v;
}

// The submenu reports `pointer-events: none` in jsdom while it opens.
const setupUser = () => userEvent.setup({ pointerEventsCheck: 0 });

/** Picks an option the way a keyboard user does (jsdom's synthetic pointer clicks don't reach Base UI radio items). */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  name: string | RegExp,
) {
  const option = await screen.findByRole('menuitemradio', { name });
  option.focus();
  await user.keyboard('{Enter}');
}

/** Both sections share the section-items fixture, so lesson rows repeat; the first is used. */
async function openAvailability(
  user: ReturnType<typeof userEvent.setup>,
  rowLabel: string,
) {
  await user.click(
    (await screen.findAllByRole('button', { name: `${rowLabel}: actions` }))[0],
  );
  await user.click(
    await screen.findByRole('menuitem', { name: 'Available in' }),
  );
}

const lessonRow = async (name: string) =>
  (await screen.findAllByRole('button', { name }))[0].closest('li')!;

beforeEach(() => {
  resetSession();
  signInAdmin();
});

describe('Studio “Available in” control', () => {
  it('offers the four choices, never neither, and saves a section as study-only in one request', async () => {
    const user = setupUser();
    renderApp(content);
    await openAvailability(user, `Section ${firstSection.name}`);
    const options = (await screen.findAllByRole('menuitemradio')).map(
      (o) => o.textContent,
    );
    expect(options).toEqual([
      'Same as module (currently Both modes)',
      'Both modes',
      'Study mode only',
      'Strict mode only',
    ]);
    // Nothing stored: the first choice is selected.
    expect(
      screen.getByRole('menuitemradio', { name: /^Same as module/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await choose(user, 'Study mode only');
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(SECTION_AVAILABILITY, {
        params: {
          path: {
            versionId: SAMPLE.versionId,
            moduleId: firstModule.moduleId,
            sectionId: firstSection.sectionId,
          },
        },
        body: { mode: 'study' },
      }),
    );
    expect(api.PUT).toHaveBeenCalledTimes(1);
  });

  it('shows a study-only section, and its lessons set to “Same as section” as inherited', async () => {
    withGet({
      [VERSION]: version({
        section: { studyModeEnabled: true, strictModeEnabled: false },
      }),
    });
    const user = setupUser();
    renderApp(content);
    expect(await screen.findByText('Study mode only')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: `Expand ${firstSection.name}` }),
    );
    for (const item of [firstItem, secondItem])
      expect(
        within(await lessonRow(item.name)).getByText(
          'Study mode only (inherited)',
        ),
      ).toBeInTheDocument();
    await openAvailability(user, `Lesson ${firstItem.name}`);
    expect(
      await screen.findByRole('menuitemradio', {
        name: 'Same as section (currently Study mode only)',
      }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('in a strict-only module, a video with no setting of its own is “Same as module (currently Strict mode only)”', async () => {
    withGet({
      [VERSION]: version({
        module: { studyModeEnabled: false, strictModeEnabled: true },
      }),
    });
    const user = setupUser();
    renderApp(content);
    expect(await screen.findByText('Strict mode only')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(
      within(await lessonRow(secondItem.name)).getByText(
        'Strict mode only (inherited)',
      ),
    ).toBeInTheDocument();
    await openAvailability(user, `Lesson ${secondItem.name}`);
    expect(
      await screen.findByRole('menuitemradio', {
        name: 'Same as module (currently Strict mode only)',
      }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('lets one video in a study-only module be in both modes, and the others stay inherited', async () => {
    withGet({
      [VERSION]: version({
        module: { studyModeEnabled: true, strictModeEnabled: false },
      }),
      [ITEMS]: [
        firstItem,
        { ...secondItem, studyModeEnabled: true, strictModeEnabled: true },
      ],
    });
    const user = setupUser();
    renderApp(content);
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    const video = await lessonRow(secondItem.name);
    expect(within(video).queryByText(/mode only/)).not.toBeInTheDocument();
    expect(
      within(await lessonRow(firstItem.name)).getByText(
        'Study mode only (inherited)',
      ),
    ).toBeInTheDocument();
    await openAvailability(user, `Lesson ${secondItem.name}`);
    expect(
      await screen.findByRole('menuitemradio', { name: 'Both modes' }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('saves a lesson back to “Same as …”, which clears both settings', async () => {
    withGet({
      [ITEMS]: [
        { ...firstItem, studyModeEnabled: false, strictModeEnabled: true },
        secondItem,
      ],
    });
    const user = setupUser();
    renderApp(content);
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(
      within(await lessonRow(firstItem.name)).getByText('Strict mode only'),
    ).toBeInTheDocument();
    await openAvailability(user, `Lesson ${firstItem.name}`);
    expect(
      await screen.findByRole('menuitemradio', { name: 'Strict mode only' }),
    ).toHaveAttribute('aria-checked', 'true');
    await choose(user, /^Same as section/);
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(ITEM_AVAILABILITY, {
        params: {
          path: { versionId: SAMPLE.versionId, itemId: firstItem._id },
        },
        body: { mode: 'inherit' },
      }),
    );
  });

  it('keeps the saved value and names the lesson when the backend refuses a save that would leave it in no mode', async () => {
    api.PUT.mockImplementation(async () => ({
      data: undefined,
      error: {
        message:
          'This change would leave content in neither study mode nor strict mode.',
        name: 'NO_MODE_AVAILABLE',
        details: {
          nodes: [{ level: 'item', id: firstItem._id, name: firstItem.name }],
        },
      },
      response: new Response(null, { status: 409 }),
    }));
    const user = setupUser();
    renderApp(content);
    await openAvailability(user, `Module ${firstModule.name}`);
    await choose(user, 'Strict mode only');
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(MODULE_AVAILABILITY, {
        params: {
          path: { versionId: SAMPLE.versionId, moduleId: firstModule.moduleId },
        },
        body: { mode: 'strict' },
      }),
    );
    expect(
      await screen.findByText(
        `Not saved: “${firstItem.name}” would be left in neither study nor strict mode.`,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Strict mode only')).not.toBeInTheDocument();
    await openAvailability(user, `Module ${firstModule.name}`);
    expect(
      await screen.findByRole('menuitemradio', { name: /^Same as course/ }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('explains any other failed save and keeps the saved value', async () => {
    api.PUT.mockImplementation(async () => ({
      data: undefined,
      error: { message: 'Server unavailable' },
      response: new Response(null, { status: 500 }),
    }));
    const user = setupUser();
    renderApp(content);
    await openAvailability(user, `Module ${firstModule.name}`);
    await choose(user, 'Study mode only');
    expect(
      await screen.findByText(/Availability wasn’t saved: Server unavailable/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Study mode only')).not.toBeInTheDocument();
  });

  it('marks legacy content saved in neither mode with “No mode”', async () => {
    withGet({
      [ITEMS]: [
        {
          ...firstItem,
          studyModeEnabled: false,
          strictModeEnabled: false,
          noModeAvailable: true,
        },
        secondItem,
      ],
    });
    const user = setupUser();
    renderApp(content);
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(
      within(await lessonRow(firstItem.name)).getByText('No mode'),
    ).toBeInTheDocument();
    expect(
      within(await lessonRow(secondItem.name)).queryByText('No mode'),
    ).not.toBeInTheDocument();
  });
});

describe('Studio controls in a single-mode course', () => {
  it('greys out every control with “This course is strict mode only”, keeping the stored choices', async () => {
    withGet({
      [VERSION]: version({
        courseMode: 'strict',
        section: { studyModeEnabled: true, strictModeEnabled: false },
      }),
    });
    const user = setupUser();
    renderApp(content);
    await openAvailability(user, `Section ${firstSection.name}`);
    expect(
      await screen.findByText('This course is strict mode only.'),
    ).toBeInTheDocument();
    const options = screen.getAllByRole('menuitemradio');
    for (const o of options) expect(o).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('menuitemradio', { name: 'Study mode only' }),
    ).toHaveAttribute('aria-checked', 'true');
    screen.getByRole('menuitemradio', { name: 'Both modes' }).focus();
    await user.keyboard('{Enter}');
    expect(api.PUT).not.toHaveBeenCalled();
  });

  it('says “This course is study mode only” in a study-only course', async () => {
    withGet({ [VERSION]: version({ courseMode: 'study' }) });
    const user = setupUser();
    renderApp(content);
    await openAvailability(user, `Module ${firstModule.name}`);
    expect(
      await screen.findByText('This course is study mode only.'),
    ).toBeInTheDocument();
  });

  it('enables the controls again, with their stored choices, when the course goes back to both modes', async () => {
    let courseMode = 'strict';
    const fallback = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === VERSION
        ? ok(
            version({
              courseMode,
              section: { studyModeEnabled: true, strictModeEnabled: false },
            }),
          )
        : fallback(p, ...rest),
    );
    const put = api.PUT.getMockImplementation()!;
    api.PUT.mockImplementation(
      async (
        p: string,
        init: { body: { courseMode: string } },
        ...rest: unknown[]
      ) => {
        if (p === COURSE_MODE) {
          courseMode = init.body.courseMode;
          return ok({ versionId: SAMPLE.versionId, courseMode });
        }
        return put(p, init, ...rest);
      },
    );
    const user = setupUser();
    renderApp(
      `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}?tab=proctoring`,
    );
    await user.click(await screen.findByRole('tab', { name: 'Settings' }));
    await user.click(
      await screen.findByRole('radio', { name: 'Both modes (default)' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(courseMode).toBe('both'));

    await user.click(screen.getByRole('tab', { name: 'Content' }));
    await openAvailability(user, `Section ${firstSection.name}`);
    const study = await screen.findByRole('menuitemradio', {
      name: 'Study mode only',
    });
    expect(study).toHaveAttribute('aria-checked', 'true');
    expect(study).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/This course is/)).not.toBeInTheDocument();
  });
});

describe('studio outline collapsing', () => {
  const [, secondModule] = fixtures.courseVersion.modules;
  const itemRequests = () =>
    api.GET.mock.calls.filter(([p]) => p === ITEMS).length;

  it('starts with sections collapsed and loads no lessons until one is opened', async () => {
    const user = setupUser();
    renderApp(content);
    expect(
      await screen.findByRole('button', {
        name: `Expand ${firstSection.name}`,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: firstItem.name }),
    ).not.toBeInTheDocument();
    expect(itemRequests()).toBe(0);

    await user.click(
      screen.getByRole('button', { name: `Expand ${firstSection.name}` }),
    );
    expect(
      await screen.findByRole('button', { name: firstItem.name }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: `Collapse ${firstSection.name}` }),
    ).toBeInTheDocument();
    // Only the opened section asked for its lessons.
    expect(itemRequests()).toBe(1);
  });

  it('expands and collapses every module and section at once', async () => {
    const user = setupUser();
    renderApp(content);
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    for (const m of fixtures.courseVersion.modules)
      for (const sec of m.sections)
        expect(
          screen.getByRole('button', { name: `Collapse ${sec.name}` }),
        ).toBeInTheDocument();
    expect(
      (await screen.findAllByRole('button', { name: firstItem.name })).length,
    ).toBe(fixtures.courseVersion.modules.length);

    await user.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(
      screen.getByRole('button', { name: `Expand ${firstModule.name}` }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: `Expand ${secondModule.name}` }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: firstItem.name }),
      ).not.toBeInTheDocument(),
    );
  });
});
