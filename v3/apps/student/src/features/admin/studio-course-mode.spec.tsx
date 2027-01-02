import { screen, waitFor } from '@testing-library/react';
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

const settingsTab = `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}?tab=proctoring`;
const SETTINGS = '/api/setting/course-setting/{courseId}/{versionId}';
const SETTINGS_PUT =
  '/api/setting/course-setting/{courseId}/{versionId}/proctoring';
const COURSE_MODE = '/api/courses/versions/{versionId}/mode';

function withGet(overrides: Record<string, unknown>) {
  const fallback = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
    p in overrides ? ok(overrides[p]) : fallback(p, ...rest),
  );
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  renderApp(settingsTab);
  await user.click(await screen.findByRole('tab', { name: 'Settings' }));
}

beforeEach(() => {
  resetSession();
  signInAdmin();
});

describe('Studio course mode', () => {
  it('offers the three course modes next to linear progression, with both modes selected by default', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    const group = await screen.findByRole('radiogroup', {
      name: 'Course mode',
    });
    expect(group).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: 'Both modes (default)' }),
    ).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Strict mode only' }),
    ).not.toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Study mode only' }),
    ).not.toBeChecked();
  });

  it('saves “Strict mode only” through its own endpoint, never the settings PUT, leaving linear progression untouched', async () => {
    // The backend stores the mode on the version, which refetches after the save.
    let courseMode: string | undefined;
    const get = api.GET.getMockImplementation()!;
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
      p === '/api/courses/versions/{versionId}'
        ? ok({ ...fixtures.courseVersion, courseMode })
        : get(p, ...rest),
    );
    const put = api.PUT.getMockImplementation()!;
    api.PUT.mockImplementation(
      async (
        p: string,
        init: { body: { courseMode: string } },
        ...rest: unknown[]
      ) => {
        if (p !== COURSE_MODE) return put(p, init, ...rest);
        courseMode = init.body.courseMode;
        return ok({ versionId: SAMPLE.versionId, courseMode });
      },
    );
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(
      await screen.findByRole('radio', { name: 'Strict mode only' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(COURSE_MODE, {
        params: { path: { versionId: SAMPLE.versionId } },
        body: { courseMode: 'strict' },
      }),
    );
    expect(api.PUT.mock.calls.some(([p]) => p === SETTINGS_PUT)).toBe(false);
    expect(await screen.findByText('Course mode saved.')).toBeInTheDocument();
    expect(
      screen.getByRole('radio', { name: 'Strict mode only' }),
    ).toBeChecked();
  });

  it('saves the course mode and the other settings separately when both change', async () => {
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(
      await screen.findByRole('radio', { name: 'Study mode only' }),
    );
    await user.click(screen.getByRole('switch', { name: /Face count/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(api.PUT.mock.calls.some(([p]) => p === SETTINGS_PUT)).toBe(true),
    );
    const body = api.PUT.mock.calls.find(([p]) => p === SETTINGS_PUT)![1].body;
    expect(body).not.toHaveProperty('courseMode');
    expect(body.linearProgressionEnabled).toBe(
      fixtures.courseSettings.settings.linearProgressionEnabled,
    );
    expect(api.PUT).toHaveBeenCalledWith(
      COURSE_MODE,
      expect.objectContaining({ body: { courseMode: 'study' } }),
    );
  });

  it('shows the saved course mode again with an error toast when saving fails', async () => {
    api.PUT.mockImplementation(async () => ({
      data: undefined,
      error: { message: 'Server unavailable' },
      response: new Response(null, { status: 500 }),
    }));
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(
      await screen.findByRole('radio', { name: 'Strict mode only' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText(
        'The course mode wasn’t saved: Server unavailable',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'Both modes (default)' }),
      ).toBeChecked(),
    );
    expect(
      screen.getByRole('radio', { name: 'Strict mode only' }),
    ).not.toBeChecked();
  });

  it('shows a strict-only course as strict-only, and discard goes back to it', async () => {
    withGet({
      '/api/courses/versions/{versionId}': {
        ...fixtures.courseVersion,
        courseMode: 'strict',
      },
    });
    const user = userEvent.setup();
    await openSettings(user);
    expect(
      await screen.findByRole('radio', { name: 'Strict mode only' }),
    ).toBeChecked();
    await user.click(
      screen.getByRole('radio', { name: 'Both modes (default)' }),
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(
      screen.getByRole('radio', { name: 'Strict mode only' }),
    ).toBeChecked();
    expect(api.PUT).not.toHaveBeenCalled();
  });
});

describe('studio course settings', () => {
  it('keeps linear progression on when saving a course whose value was never set', async () => {
    const { linearProgressionEnabled: _unset, ...rest } =
      fixtures.courseSettings.settings;
    withGet({ [SETTINGS]: { ...fixtures.courseSettings, settings: rest } });
    const user = userEvent.setup();
    await openSettings(user);
    await user.click(await screen.findByRole('switch', { name: /Face count/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(SETTINGS_PUT, expect.anything()),
    );
    const body = api.PUT.mock.calls.find((c) => c[0] === SETTINGS_PUT)![1].body;
    expect(body.linearProgressionEnabled).toBe(true);
  });
});
