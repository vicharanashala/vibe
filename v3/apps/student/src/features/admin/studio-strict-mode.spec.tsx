import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession } from '@/test/session';
import { SAMPLE, signInAdmin } from '@/test/studio';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), ...(await import('@/test/session')).firebaseAuthFns }));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const content = `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}?tab=content`;
const VERSION = '/api/courses/versions/{versionId}';
const ITEMS = '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items';
const MODULE_STRICT = '/api/courses/versions/{versionId}/modules/{moduleId}/strict-mode';
const ITEM_STRICT = '/api/courses/versions/{versionId}/items/{itemId}/strict-mode';

const [firstModule] = fixtures.courseVersion.modules;
const [firstItem, secondItem] = fixtures.sectionItems;

function withGet(overrides: Record<string, unknown>) {
  const fallback = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => (p in overrides ? ok(overrides[p]) : fallback(p, ...rest)));
}

function versionWithModuleRemovedFromStrict() {
  const version = structuredClone(fixtures.courseVersion);
  (version.modules[0] as { strictModeEnabled?: boolean }).strictModeEnabled = false;
  return version;
}

const setupUser = () => userEvent.setup({ pointerEventsCheck: 0 });

async function choose(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  const option = await screen.findByRole('menuitemradio', { name });
  option.focus();
  await user.keyboard('{Enter}');
}

async function openStrictMenu(user: ReturnType<typeof userEvent.setup>, rowLabel: string) {
  await user.click((await screen.findAllByRole('button', { name: `${rowLabel}: actions` }))[0]);
  await user.click(await screen.findByRole('menuitem', { name: 'Strict mode' }));
}

beforeEach(() => {
  resetSession();
  signInAdmin();
});

describe('studio strict-mode switches', () => {
  it('removes a module from strict mode', async () => {
    const user = setupUser();
    renderApp(content);
    await openStrictMenu(user, `Module ${firstModule.name}`);
    await choose(user, /Off: removed from strict mode/);
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(MODULE_STRICT, {
        params: { path: { versionId: SAMPLE.versionId, moduleId: firstModule.moduleId } },
        body: { strictModeEnabled: false },
      }),
    );
  });

  it('shows a removed module, and its sections and lessons as inherited', async () => {
    withGet({ [VERSION]: versionWithModuleRemovedFromStrict() });
    renderApp(content);
    expect(await screen.findByText('Removed from strict mode')).toBeInTheDocument();
    await setupUser().click(screen.getByRole('button', { name: 'Expand all' }));
    await waitFor(() => expect(screen.getAllByText('Removed from strict mode (inherited)').length).toBeGreaterThanOrEqual(3));
  });

  it('lets one lesson turn strict mode back on inside a removed module, and inherit back', async () => {
    withGet({
      [VERSION]: versionWithModuleRemovedFromStrict(),
      [ITEMS]: [{ ...firstItem, strictModeEnabled: true }, secondItem],
    });
    const user = setupUser();
    renderApp(content);
    await user.click(await screen.findByRole('button', { name: 'Expand all' }));
    const firstRow = (await screen.findAllByRole('button', { name: firstItem.name }))[0].closest('li')!;
    expect(within(firstRow).getByText('In strict mode')).toBeInTheDocument();
    const secondRow = screen.getAllByRole('button', { name: secondItem.name })[0].closest('li')!;
    expect(within(secondRow).getByText('Removed from strict mode (inherited)')).toBeInTheDocument();

    await openStrictMenu(user, `Lesson ${firstItem.name}`);
    expect(await screen.findByRole('menuitemradio', { name: /On: counts towards strict progress/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await choose(user, 'Inherit (off)');
    await waitFor(() =>
      expect(api.PUT).toHaveBeenCalledWith(ITEM_STRICT, {
        params: { path: { versionId: SAMPLE.versionId, itemId: firstItem._id } },
        body: { strictModeEnabled: null },
      }),
    );
  });

  it('explains a failed save and keeps the saved value', async () => {
    api.PUT.mockImplementation(async () => ({
      data: undefined,
      error: { message: 'Server unavailable' },
      response: new Response(null, { status: 500 }),
    }));
    const user = setupUser();
    renderApp(content);
    await openStrictMenu(user, `Module ${firstModule.name}`);
    await choose(user, /Off: removed from strict mode/);
    expect(await screen.findByText(/Strict mode wasn’t saved: Server unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('Removed from strict mode')).not.toBeInTheDocument();
  });
});
