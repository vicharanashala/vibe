import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FaceEnrollment } from './face-enrollment';
import { readFace } from './use-face-recognition';

const save = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false }));
vi.mock('@/features/courses/queries', () => ({ useUpdateFaceReference: () => save }));

/** What the detector finds, by input size: a face's numbers, or undefined. */
const faceapi = vi.hoisted(() => ({
  found: vi.fn(),
  TinyFaceDetectorOptions: class {
    constructor(public options: { inputSize: number }) {}
  },
  detectSingleFace: (_source: unknown, { options }: { options: { inputSize: number } }) => ({
    withFaceLandmarks: () => ({ withFaceDescriptor: async () => faceapi.found(options.inputSize) }),
  }),
}));
vi.mock('@vladmandic/face-api', () => faceapi);
vi.mock('./use-face-recognition', async (orig) => ({
  ...(await orig<object>()),
  loadFaceModels: async () => ({ fromCache: true, saved: true }),
}));

// What the photo check sees, frame by frame.
const good = { light: 220, faces: 1, height: 0.5, left: 0.3, right: 0.7, turn: 0, nod: 5, tilt: 0, eyesClosed: 0.1, lookingSideways: 0.1, lookingDown: 0.1 };
const look = vi.hoisted(() => vi.fn());
vi.mock('./face-photo-check', async (orig) => ({ ...(await orig<object>()), loadPhotoCheck: async () => look }));

const face = { descriptor: new Float32Array(128).fill(0.5), detection: { score: 0.9 } };
const stream = {} as MediaStream;

function show() {
  const videoRef = createRef<HTMLVideoElement>() as { current: HTMLVideoElement | null };
  const video = document.createElement('video');
  Object.defineProperties(video, { videoWidth: { value: 640 }, videoHeight: { value: 480 } });
  videoRef.current = video;
  return render(<FaceEnrollment videoRef={videoRef} stream={stream} courseId="c" versionId="v" onDone={vi.fn()} />);
}
const preview = () => document.querySelector('video');

beforeEach(() => {
  faceapi.found.mockReset();
  save.mutate.mockReset();
  look.mockReset().mockReturnValue(good);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,x');
});

describe('readFace', () => {
  it('looks for a close face first, then for one further back', async () => {
    faceapi.found.mockImplementation((size: number) => (size === 512 ? face : undefined));
    expect(await readFace(document.createElement('canvas'))).toMatchObject({ score: 0.9, embedding: { length: 128 } });
    expect(faceapi.found.mock.calls).toEqual([[224], [512]]);
  });

  it('finds nothing when there is no face', async () => {
    expect(await readFace(document.createElement('canvas'))).toBeNull();
  });
});

describe('reference photo', () => {
  it('shows the camera again after Retake', async () => {
    faceapi.found.mockReturnValue(face);
    const user = userEvent.setup();
    show();
    const first = preview();
    expect(first?.srcObject).toBe(stream);
    await user.click(await screen.findByRole('button', { name: 'Capture photo' }));
    await user.click(await screen.findByRole('button', { name: 'Retake' }, { timeout: 3000 }));
    expect(preview()).not.toBe(first);
    expect(preview()?.srcObject).toBe(stream);
  });

  it('tries a few moments of video before giving up', async () => {
    // Nothing in the first two frames (a blink), then a face.
    for (let i = 0; i < 4; i++) faceapi.found.mockReturnValueOnce(undefined);
    faceapi.found.mockReturnValue(face);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Capture photo' }));
    await user.click(await screen.findByRole('button', { name: 'Use this photo' }, { timeout: 3000 }));
    expect(save.mutate.mock.calls[0][0]).toMatchObject({ profileImage: 'data:image/jpeg;base64,x' });
    expect(save.mutate.mock.calls[0][0].faceEmbedding).toHaveLength(128);
  });

  it('says what to fix while the student gets ready', async () => {
    look.mockReturnValue({ ...good, eyesClosed: 0.7 });
    show();
    expect(await screen.findByText('Open your eyes and look at the screen.')).toBeInTheDocument();
    look.mockReturnValue(good);
    expect(await screen.findByText(/Looks good/)).toBeInTheDocument();
  });

  it('refuses a photo with the reason, and saves nothing', async () => {
    faceapi.found.mockReturnValue(face);
    look.mockReturnValue({ ...good, light: 100 });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Capture photo' }));
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Photo not taken. It’s too dark.');
    expect(screen.queryByRole('button', { name: 'Use this photo' })).not.toBeInTheDocument();
  });

  it('refuses a face that isn’t clear, and one that keeps changing', async () => {
    faceapi.found.mockReturnValue({ ...face, detection: { score: 0.6 } });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Capture photo' }));
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Your face isn’t clear');

    let n = 0;
    faceapi.found.mockImplementation(() => ({ descriptor: new Float32Array(128).fill(n++ % 2 ? 0.5 : 0.4), detection: { score: 0.9 } }));
    await user.click(screen.getByRole('button', { name: 'Capture photo' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Hold still'), { timeout: 3000 });
  });
});
