import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { courseKeys } from '@/features/courses/queries';
import { queryClient } from '@/lib/query-client';
import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession, signInStudent } from '@/test/session';

import { IDLE_READINESS, READY, type Readiness } from './proctoring/readiness';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), ...(await import('@/test/session')).firebaseAuthFns }));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

// Each check's readiness, set per test; the real hooks download models.
const checks = vi.hoisted(() => ({
  faceCount: { readiness: null as unknown, retry: vi.fn(), count: 1 },
  voice: { readiness: null as unknown, retry: vi.fn() },
  recognition: 'matched',
}));
vi.mock('./detectors/use-face-count-detector', () => ({
  useFaceCountDetector: (_ref: unknown, enabled: boolean) => ({
    faceCount: checks.faceCount.count,
    readiness: enabled ? checks.faceCount.readiness : { state: 'ready' },
    retry: checks.faceCount.retry,
  }),
}));
vi.mock('./detectors/use-voice-detector', () => ({
  useVoiceDetector: (_stream: unknown, enabled: boolean) => ({
    isSpeaking: false,
    readiness: enabled ? checks.voice.readiness : { state: 'ready' },
    retry: checks.voice.retry,
  }),
}));

vi.mock('./detectors/use-face-recognition', async (orig) => ({
  ...(await orig<object>()),
  useFaceRecognition: () => ({ status: checks.recognition, readiness: { state: 'ready' }, retry: vi.fn() }),
}));

const loader = vi.hoisted(() => ({ clearProctoringCache: vi.fn(async () => undefined), clearAppFiles: vi.fn(async () => undefined) }));
vi.mock('./proctoring/model-loader', async (orig) => ({ ...(await orig<object>()), ...loader }));

// Real diagnostics would reach the model hosts from the test.
vi.mock('./proctoring/diagnostics', async (orig) => ({
  ...(await orig<object>()),
  runDiagnostics: async function* () {
    yield { id: 'wasm', label: 'WebAssembly', status: 'pass', detail: 'Supported.' };
  },
}));

const enrollment = fixtures.enrollments.enrollments[0];
const path = fixtures.currentPath;
const lessonUrl = `/learn/${enrollment.courseId}/${enrollment.courseVersionId}/${path.module.id}/${path.section.id}/${path.item.id}`;
const ITEM = '/api/courses/{courseId}/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/item/{itemId}';
const CONSENT = '/api/users/enrollments/courses/{courseId}/versions/{versionId}/ethics-consent';

function lessonWith(...detectors: string[]) {
  const item = structuredClone(fixtures.itemBlog);
  for (const d of item.item.proctoringDetectors) d.settings.enabled = detectors.includes(d.detectorName);
  const base = api.GET.getMockImplementation()!;
  api.GET.mockImplementation(async (p: string, ...rest: unknown[]) =>
    p === CONSENT ? ok({ signed: true }) : p === ITEM ? ok(item) : base(p, ...rest),
  );
}

const track = { readyState: 'live', muted: false, addEventListener: vi.fn(), stop: vi.fn() };
function liveCamera() {
  track.stop.mockClear();
  const stream = { getVideoTracks: () => [track], getAudioTracks: () => [track], getTracks: () => [track, track] };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream), enumerateDevices: vi.fn(async () => []) },
  });
}

const r = (over: Partial<Readiness>): Readiness => ({ ...IDLE_READINESS, ...over });
const setup = () => screen.findByRole('list', { name: 'Proctoring setup' });

beforeEach(() => {
  resetSession();
  signInStudent();
  liveCamera();
  checks.faceCount.readiness = READY;
  checks.faceCount.count = 1;
  checks.voice.readiness = READY;
  checks.recognition = 'matched';
  checks.faceCount.retry.mockClear();
  checks.voice.retry.mockClear();
});
afterEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
});

describe('proctored lesson setup', () => {
  it('lists only the camera and microphone when only the camera check is on', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => new Promise(() => undefined)), enumerateDevices: vi.fn(async () => []) },
    });
    lessonWith('cameraMic');
    renderApp(lessonUrl);
    const list = within(await setup());
    expect(list.getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))).toEqual(['Camera', 'Microphone']);
    expect(list.getAllByText('Waiting for your browser to allow access…')).toHaveLength(2);
  });

  it('shows each model the lesson needs, with its own status', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    checks.faceCount.readiness = r({ state: 'downloading', received: 1024 * 1024, total: 4 * 1024 * 1024 });
    checks.voice.readiness = r({ state: 'ready', fromCache: true });
    renderApp(lessonUrl);
    const list = within(await setup());
    await waitFor(() => expect(list.getByRole('listitem', { name: 'Camera' })).toHaveTextContent('On'));
    expect(list.getByRole('listitem', { name: 'Face detection' })).toHaveTextContent('Downloading: 1.0 of 4.0 MB · 25%');
    expect(list.getByRole('listitem', { name: 'Voice detection' })).toHaveTextContent('Saved on this device');
  });

  it('opens the lesson once everything is ready', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    renderApp(lessonUrl);
    expect(await screen.findByRole('heading', { name: fixtures.itemBlog.item.name })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Proctoring setup' })).not.toBeInTheDocument());
    expect(screen.getByText(fixtures.itemBlog.item.details.content).closest('[aria-hidden="true"]')).toBeNull();
  });

  it('keeps the checklist open on a failed model, and retries only that check', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    checks.voice.readiness = r({ state: 'failed', error: 'Couldn’t reach the model server.' });
    renderApp(lessonUrl);
    const list = within(await setup());
    expect(screen.getByRole('heading', { name: 'Something needs your attention' })).toBeInTheDocument();
    const voice = within(list.getByRole('listitem', { name: 'Voice detection' }));
    expect(voice.getByText('Failed: couldn’t reach the model server.')).toBeInTheDocument();
    await userEvent.click(voice.getByRole('button', { name: /Try again/ }));
    expect(checks.voice.retry).toHaveBeenCalledTimes(1);
    expect(checks.faceCount.retry).not.toHaveBeenCalled();
  });

  it('“Download models again” clears the saved models and restarts every check without a reload', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    checks.voice.readiness = r({ state: 'failed', error: 'The download was interrupted.' });
    renderApp(lessonUrl);
    await setup();
    await userEvent.click(screen.getByRole('button', { name: /More fixes/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Download models again/ }));
    await waitFor(() => expect(checks.voice.retry).toHaveBeenCalled());
    expect(loader.clearProctoringCache).toHaveBeenCalled();
    expect(checks.faceCount.retry).toHaveBeenCalled();
  });

  it('opens diagnostics from the checklist without leaving the lesson', async () => {
    lessonWith('voiceDetection');
    checks.voice.readiness = r({ state: 'failed', error: 'Couldn’t reach the model server.' });
    renderApp(lessonUrl);
    await setup();
    await userEvent.click(screen.getByRole('button', { name: /Run diagnostics/ }));
    expect(await screen.findByRole('heading', { name: 'Check my device' })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Diagnostics results' })).toBeInTheDocument();
  });

  it('reopens diagnostics from the lesson header once the lesson is open', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    renderApp(lessonUrl);
    await screen.findByRole('heading', { name: fixtures.itemBlog.item.name });
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Proctoring setup' })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Check my device' }));
    expect(await screen.findByRole('list', { name: 'Diagnostics results' })).toBeInTheDocument();
  });

  it('shows a clear live camera preview in a face notice, in front of the dimmed lesson', async () => {
    lessonWith('faceCountDetection');
    checks.faceCount.count = 0;
    renderApp(lessonUrl);
    const notice = await screen.findByRole('alertdialog', { name: 'No face detected' });
    expect(within(notice).getByLabelText('Your camera preview')).toBeInTheDocument();
  });

  it('shows the preview for more than one face too', async () => {
    lessonWith('faceCountDetection');
    checks.faceCount.count = 2;
    renderApp(lessonUrl);
    const notice = await screen.findByRole('alertdialog', { name: 'Multiple faces detected' });
    expect(within(notice).getByLabelText('Your camera preview')).toBeInTheDocument();
  });

  it('plays the video the checks read frames from, and keeps it rendered', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    lessonWith('faceCountDetection');
    renderApp(lessonUrl);
    await screen.findByLabelText('Your camera');
    const capture = screen.getByTestId('proctoring-capture');
    expect(play.mock.instances).toContain(capture);
    expect(capture).not.toHaveClass('hidden');
    play.mockRestore();
  });

  it('shows no setup and opens no camera in study mode', async () => {
    lessonWith('faceCountDetection', 'voiceDetection');
    renderApp(`${lessonUrl}?track=blue`);
    expect(await screen.findByRole('heading', { name: fixtures.itemBlog.item.name })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Proctoring setup' })).not.toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('proctoring session', () => {
  const CURRENT_PATH = '/api/users/progress/courses/{courseId}/versions/{versionId}/current-path';
  const REFERENCE = '/api/users/me/face-reference';
  const nextUrl = lessonUrl.replace(path.item.id, 'next-item');

  /** The usual lesson, then one called "Next lesson" with its own checks. */
  function twoLessons(first: string[], second: string[]) {
    lessonWith(...first);
    const base = api.GET.getMockImplementation()!;
    const next = structuredClone(fixtures.itemBlog);
    next.item._id = 'next-item';
    next.item.name = 'Next lesson';
    for (const d of next.item.proctoringDetectors) d.settings.enabled = second.includes(d.detectorName);
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
      if (p === CURRENT_PATH && movedOn) return ok(movedPath);
      const itemId = (rest[0] as { params?: { path?: { itemId?: string } } })?.params?.path?.itemId;
      if (p === ITEM && itemId === 'next-item') return ok(next);
      if (p === REFERENCE) return ok({ label: 'Student', profileImage: null, faceEmbedding: Array(128).fill(0) });
      return base(p, ...rest);
    });
  }
  const movedPath = { ...path, item: { ...path.item, id: 'next-item' } };
  let movedOn = false;
  beforeEach(() => {
    movedOn = false;
  });
  async function openFirst() {
    const { router } = renderApp(lessonUrl);
    await screen.findByLabelText('Your camera');
    await screen.findByRole('button', { name: 'Continue' });
    return router;
  }
  /** What Continue does once the lesson is saved: store the new progress pointer, then open that lesson. */
  async function goNext(router: Awaited<ReturnType<typeof openFirst>>) {
    movedOn = true;
    await act(async () => {
      queryClient.setQueryData(courseKeys.currentPath(enrollment.courseId, enrollment.courseVersionId), movedPath);
      await router.navigate({ to: nextUrl });
    });
  }

  it('keeps the camera and face match going into the next lesson, with no setup again', async () => {
    twoLessons(['faceRecognition'], ['faceRecognition']);
    const router = await openFirst();
    const capture = screen.getByTestId('proctoring-capture');
    await goNext(router);
    expect(await screen.findByRole('heading', { name: 'Next lesson' })).toBeInTheDocument();
    await screen.findByRole('button', { name: 'Continue' });
    expect(screen.getByTestId('proctoring-capture')).toBe(capture);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).not.toHaveBeenCalled();
    expect(api.GET.mock.calls.filter(([p]) => p === REFERENCE)).toHaveLength(1);
    expect(screen.queryByRole('list', { name: 'Proctoring setup' })).not.toBeInTheDocument();
  });

  it('keeps the camera on however long the next lesson takes to load', async () => {
    twoLessons(['faceRecognition'], ['faceRecognition']);
    const base = api.GET.getMockImplementation()!;
    let arrive!: () => void;
    const slow = new Promise<void>((resolve) => (arrive = resolve));
    api.GET.mockImplementation(async (p: string, ...rest: unknown[]) => {
      const itemId = (rest[0] as { params?: { path?: { itemId?: string } } })?.params?.path?.itemId;
      if (p === ITEM && itemId === 'next-item') await slow;
      return base(p, ...rest);
    });
    const router = await openFirst();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await goNext(router);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(screen.getByLabelText('Your camera')).toBeInTheDocument();
      expect(track.stop).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    arrive();
    expect(await screen.findByRole('heading', { name: 'Next lesson' })).toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('opens the next lesson blocked when someone else sat down while it was loading', async () => {
    twoLessons(['faceRecognition'], ['faceRecognition']);
    const router = await openFirst();
    checks.recognition = 'mismatched';
    await goNext(router);
    expect(await screen.findByRole('alertdialog', { name: 'Face doesn’t match' })).toBeInTheDocument();
  });

  it('drops a half-done photo retake when the student moves to another lesson', async () => {
    checks.recognition = 'mismatched';
    twoLessons(['faceRecognition'], ['faceRecognition']);
    const { router } = renderApp(lessonUrl);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Add a new reference photo' }));
    expect(await screen.findByRole('dialog', { name: 'Add a reference photo' })).toBeInTheDocument();
    checks.recognition = 'matched';
    await goNext(router);
    // The dialog hides between lessons anyway, so look once this one is open.
    expect(await screen.findByText('Next lesson', { selector: 'h1' })).toBeInTheDocument();
    await screen.findByLabelText('Your camera');
    expect(screen.queryByRole('dialog', { name: 'Add a reference photo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });

  it('turns the camera off when the next lesson has no checks', async () => {
    twoLessons(['faceRecognition'], []);
    const router = await openFirst();
    await goNext(router);
    expect(await screen.findByRole('heading', { name: 'Next lesson' })).toBeInTheDocument();
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(screen.queryByLabelText('Your camera')).not.toBeInTheDocument();
  });

  it.each([
    ['going back to the course page', `/courses/${enrollment.courseId}/${enrollment.courseVersionId}`],
    ['switching to study mode', `${lessonUrl}?track=blue`],
  ])('turns the camera off when %s', async (_name, to) => {
    twoLessons(['faceRecognition'], []);
    const router = await openFirst();
    await act(() => router.navigate({ to }));
    await waitFor(() => expect(track.stop).toHaveBeenCalled());
    expect(screen.queryByLabelText('Your camera')).not.toBeInTheDocument();
  });
});
