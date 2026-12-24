import { act, renderHook, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ModelLoadError } from '../proctoring/model-loader';
import { resetFaceModels, useFaceRecognition } from './use-face-recognition';

const faceapi = vi.hoisted(() => ({
  nets: {
    tinyFaceDetector: { loadFromWeightMap: vi.fn() },
    faceLandmark68Net: { loadFromWeightMap: vi.fn() },
    faceRecognitionNet: { loadFromWeightMap: vi.fn() },
  },
  tf: { io: { decodeWeights: vi.fn(() => ({})) } },
}));
vi.mock('@vladmandic/face-api', () => ({
  ...faceapi,
  TinyFaceDetectorOptions: class {},
  detectSingleFace: () => ({ withFaceLandmarks: () => ({ withFaceDescriptor: async () => live.face }) }),
}));
/** Who is in front of the camera: a face this far from the reference photo. */
const live = vi.hoisted(() => ({ face: undefined as { descriptor: number[]; detection: { score: number } } | undefined }));
const sitDown = (distance: number, score = 0.9) => {
  live.face = { descriptor: [distance, ...Array(127).fill(0)], detection: { score } };
};

const loader = vi.hoisted(() => ({ loadAssets: vi.fn() }));
vi.mock('../proctoring/model-loader', async (orig) => ({ ...(await orig<object>()), loadAssets: loader.loadAssets }));

const manifest = new TextEncoder().encode(JSON.stringify([{ paths: ['x.bin'], weights: [{ name: 'w', shape: [1], dtype: 'float32' }] }]));
function files() {
  const out: Record<string, Uint8Array> = {};
  for (const f of ['tiny_face_detector_model', 'face_landmark_68_model', 'face_recognition_model']) {
    out[`${f}-manifest`] = manifest;
    out[`${f}-weights`] = new Uint8Array(4);
  }
  return out;
}

const video = createRef<HTMLVideoElement>();
const embedding = Array(128).fill(0);

beforeEach(() => {
  resetFaceModels();
  loader.loadAssets.mockReset();
  Object.values(faceapi.nets).forEach((n) => n.loadFromWeightMap.mockClear());
});

describe('useFaceRecognition model loading', () => {
  it('reports download progress, then loads every net from the downloaded files', async () => {
    let finish!: () => void;
    loader.loadAssets.mockImplementation((_assets, onProgress) => {
      onProgress({ state: 'downloading', received: 1_048_576, total: 4_194_304 });
      return new Promise((resolve) => (finish = () => resolve({ files: files(), fromCache: false, saved: true })));
    });
    const { result } = renderHook(() => useFaceRecognition(video, embedding, true));

    await waitFor(() => expect(result.current.readiness).toMatchObject({ state: 'downloading', received: 1_048_576, total: 4_194_304 }));
    expect(result.current.status).toBe('loading');

    await act(async () => finish());
    await waitFor(() => expect(result.current.readiness.state).toBe('ready'));
    expect(result.current.readiness.fromCache).toBe(false);
    for (const net of Object.values(faceapi.nets)) expect(net.loadFromWeightMap).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('no-face');
  });

  it('says when the models came from the device', async () => {
    loader.loadAssets.mockImplementation(async (_assets, onProgress) => {
      onProgress({ state: 'cached', received: 10, total: 10 });
      return { files: files(), fromCache: true, saved: true };
    });
    const { result } = renderHook(() => useFaceRecognition(video, embedding, true));
    await waitFor(() => expect(result.current.readiness).toMatchObject({ state: 'ready', fromCache: true }));
  });

  it('fails with a reason instead of checking forever, and retry loads again', async () => {
    loader.loadAssets.mockRejectedValueOnce(new ModelLoadError('network', 'Couldn’t reach the model server.'));
    const { result } = renderHook(() => useFaceRecognition(video, embedding, true));
    await waitFor(() => expect(result.current.readiness).toMatchObject({ state: 'failed', error: 'Couldn’t reach the model server.' }));
    expect(result.current.status).toBe('loading');

    loader.loadAssets.mockResolvedValueOnce({ files: files(), fromCache: false, saved: true });
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.readiness.state).toBe('ready'));
    expect(loader.loadAssets).toHaveBeenCalledTimes(2);
  });

  it('downloads the models before a reference photo exists, for the photo capture', async () => {
    loader.loadAssets.mockResolvedValue({ files: files(), fromCache: false, saved: true });
    const { result } = renderHook(() => useFaceRecognition(video, undefined, true));
    await waitFor(() => expect(result.current.readiness.state).toBe('ready'));
    expect(result.current.status).toBe('loading');
  });

  it('loads nothing and counts as ready while the check is off', () => {
    const { result } = renderHook(() => useFaceRecognition(video, embedding, false));
    expect(loader.loadAssets).not.toHaveBeenCalled();
    expect(result.current.readiness.state).toBe('ready');
  });
});

describe('comparing the live face', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const seconds = (n: number) => act(() => vi.advanceTimersByTimeAsync(n * 1000));

  /** The student sits down and is recognised. */
  async function studentStarts() {
    loader.loadAssets.mockResolvedValue({ files: files(), fromCache: true, saved: true });
    const el = document.createElement('video');
    Object.defineProperties(el, { readyState: { value: 4 }, videoWidth: { value: 640 } });
    const ref = { current: el };
    const { result } = renderHook(() => useFaceRecognition(ref, embedding, true));
    await seconds(0); // the models load
    sitDown(0.37);
    await seconds(4);
    expect(result.current.status).toBe('matched');
    return result;
  }

  it('stops someone else who sits down mid-lesson, even one who looks similar, and lets the student back', async () => {
    // The scores measured with two real people.
    const result = await studentStarts();
    sitDown(0.53);
    await seconds(5);
    expect(result.current.status).toBe('mismatched');
    sitDown(0.24);
    await seconds(5);
    expect(result.current.status).toBe('matched');
  });

  it('isn’t fooled by a lucky moment, before or after stopping someone', async () => {
    const result = await studentStarts();
    for (let i = 0; i < 3; i++) {
      sitDown(0.55);
      await seconds(2);
      sitDown(0.48);
      await seconds(1);
    }
    expect(result.current.status).toBe('mismatched');
    sitDown(0.48);
    await seconds(2);
    sitDown(0.55);
    await seconds(1);
    expect(result.current.status).toBe('mismatched');
  });

  it('keeps going through one bad frame', async () => {
    const result = await studentStarts();
    sitDown(0.7);
    await seconds(2);
    sitDown(0.3);
    await seconds(1);
    expect(result.current.status).toBe('matched');
  });

  it('doesn’t accept a dark or turned face that is only roughly alike, and asks again after a while', async () => {
    const result = await studentStarts();
    sitDown(0.47, 0.5);
    await seconds(10);
    expect(result.current.status).toBe('matched');
    await seconds(8);
    expect(result.current.status).toBe('no-face');
    sitDown(0.3, 0.5);
    await seconds(4);
    expect(result.current.status).toBe('matched');
  });

  it('asks again when the face can’t be read for a while', async () => {
    const result = await studentStarts();
    live.face = undefined;
    await seconds(17);
    expect(result.current.status).toBe('no-face');
  });
});

describe('compiling the face models', () => {
  const flags: boolean[] = [];
  const backend = { checkCompileCompletionAsync: vi.fn(async () => undefined), getUniformLocations: vi.fn() };
  const forward = vi.fn(async () => ({}));

  beforeEach(() => {
    flags.length = 0;
    vi.clearAllMocks();
    Object.assign(faceapi.tf, {
      ready: async () => undefined,
      getBackend: () => 'webgl',
      backend: () => backend,
      env: () => ({ set: (_name: string, on: boolean) => flags.push(on) }),
      zeros: () => ({}),
      dispose: vi.fn(),
    });
    Object.values(faceapi.nets).forEach((net) => Object.assign(net, { forward }));
    loader.loadAssets.mockResolvedValue({ files: files(), fromCache: false, saved: true });
  });

  it('compiles every net before the check counts as ready, then scans normally', async () => {
    const { result } = renderHook(() => useFaceRecognition(video, embedding, true));
    await waitFor(() => expect(result.current.readiness.state).toBe('ready'));
    expect(forward).toHaveBeenCalledTimes(4);
    expect(backend.checkCompileCompletionAsync).toHaveBeenCalled();
    expect(flags).toEqual([true, false]);
  });

  it('still becomes ready, in normal mode, when compiling early fails', async () => {
    backend.checkCompileCompletionAsync.mockRejectedValueOnce(new Error('unsupported'));
    const { result } = renderHook(() => useFaceRecognition(video, embedding, true));
    await waitFor(() => expect(result.current.readiness.state).toBe('ready'));
    expect(flags).toEqual([true, false]);
  });
});
