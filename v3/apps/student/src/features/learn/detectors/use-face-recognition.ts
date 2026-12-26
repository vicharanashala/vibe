import { useEffect, useRef, useState, type RefObject } from 'react';
import * as faceapi from '@vladmandic/face-api';

import { FACE_API_NETS, faceRecognitionAssets } from '../proctoring/assets';
import { loadAssets, type GroupProgress } from '../proctoring/model-loader';
import { READY, useReadiness, type Readiness } from '../proctoring/readiness';

export const FACE_EMBEDDING_LENGTH = 128;
// Tried in order. The detector finds small faces at a large input size and large
// ones at a small size: at 512 alone it missed most faces that fill a laptop
// camera's frame, more so in a dim room. 224 finds those; 512 is for a student
// sitting further back.
const FACE_INPUT_SIZES = [224, 512];
const FACE_SCORE_THRESHOLD = 0.45;
const VERIFY_INTERVAL_MS = 1000;
// How far apart two faces may be and still count as the same person. The usual
// 0.6 let someone else sit down unnoticed: a real pair of students measured
// 0.53-0.61 apart, against at most 0.37 for the student themselves.
const MATCH_THRESHOLD = 0.5;
// A face the detector is less sure of than this is dark, turned or blurred, and
// people look alike in those: only a much closer match counts then, and nothing
// counts as a mismatch.
const CLEAR_SCORE = 0.6;
const UNCLEAR_MATCH_THRESHOLD = 0.4;
// The last few looks decide together: a bad frame (blink, motion blur) doesn't
// block the student, and a lucky one doesn't let someone else carry on.
const LOOKS = 5;
const REQUIRED_MATCHES = 3;
const REQUIRED_MISMATCHES = 3;
/** After a mismatch, so someone else can't get back in on a lucky moment. */
const REQUIRED_MATCHES_AFTER_MISMATCH = 4;
/** Without a single match for this many looks, "matched" no longer holds. */
const MATCH_EXPIRES_LOOKS = 15;

export type FaceRecognitionStatus = 'loading' | 'no-face' | 'matched' | 'mismatched';

interface FaceModelsLoaded {
  fromCache: boolean;
  saved: boolean;
}

// One load shared by live recognition and the reference-photo capture.
let modelsLoaded: Promise<FaceModelsLoaded> | null = null;
let lastProgress: GroupProgress | null = null;
const progressListeners = new Set<(progress: GroupProgress) => void>();

/** tfjs calls that face-api bundles but leaves out of its types. */
interface BundledTf {
  ready: () => Promise<void>;
  getBackend: () => string;
  /** The WebGL backend, which can compile without blocking the page. */
  backend: () => { checkCompileCompletionAsync: () => Promise<unknown>; getUniformLocations: () => void };
  env: () => { set: (flag: string, value: boolean) => void };
  dispose: (tensors: unknown[]) => void;
}

/**
 * Compiles the nets' GPU programs in the background. Otherwise the first scan
 * compiles them one by one on the page's main thread, which froze it for
 * 10-20 seconds on a laptop's integrated graphics, until the browser had them
 * cached (so a refresh seemed to fix it). Only a head start: if it fails, the
 * first scan compiles whatever is missing.
 */
async function compileFaceModels() {
  const { nets } = faceapi;
  const tf = faceapi.tf as unknown as BundledTf;
  try {
    await tf.ready();
    if (tf.getBackend() !== 'webgl') return;
    const backend = tf.backend();
    // In this mode tfjs only starts compiling; the nets' outputs are meaningless.
    tf.env().set('ENGINE_COMPILE_ONLY', true);
    const blank = (size: number) => faceapi.tf.zeros<faceapi.tf.Rank.R4>([1, size, size, 3]);
    const inputs = [blank(112), blank(150)];
    const outputs: unknown[] = [await nets.faceLandmark68Net.forward(inputs[0]), await nets.faceRecognitionNet.forward(inputs[1])];
    for (const size of FACE_INPUT_SIZES) {
      const input = blank(size);
      inputs.push(input);
      outputs.push(await nets.tinyFaceDetector.forward(input, size));
    }
    await backend.checkCompileCompletionAsync();
    backend.getUniformLocations();
    tf.dispose([...inputs, ...outputs]);
  } catch {
    // Not supported here: the first scan will just be slower.
  } finally {
    // `env` is missing only when tests stub the library.
    tf.env?.().set('ENGINE_COMPILE_ONLY', false);
  }
}

/**
 * Downloads (or reads from the device) face-api's three nets, pinned to the
 * installed library version, and loads them into face-api. A failed load is
 * forgotten so the next call tries again.
 */
export function loadFaceModels(onProgress?: (progress: GroupProgress) => void): Promise<FaceModelsLoaded> {
  if (onProgress) {
    progressListeners.add(onProgress);
    if (lastProgress) onProgress(lastProgress);
  }
  modelsLoaded ??= (async () => {
    const { files, fromCache, saved } = await loadAssets(faceRecognitionAssets(), (progress) => {
      lastProgress = progress;
      progressListeners.forEach((listener) => listener(progress));
    });
    for (const { net, file } of FACE_API_NETS) {
      const manifest = JSON.parse(new TextDecoder().decode(files[`${file}-manifest`])) as { weights: faceapi.tf.io.WeightsManifestEntry[] }[];
      const weightMap = faceapi.tf.io.decodeWeights(files[`${file}-weights`].buffer, manifest.flatMap((group) => group.weights));
      faceapi.nets[net].loadFromWeightMap(weightMap);
    }
    await compileFaceModels();
    return { fromCache, saved };
  })().catch((error: unknown) => {
    modelsLoaded = null;
    lastProgress = null;
    throw error;
  });
  const loading = modelsLoaded;
  return onProgress ? loading.finally(() => progressListeners.delete(onProgress)) : loading;
}

export interface FaceReading {
  embedding: number[];
  /** How sure the detector is, 0-1. Low for a dark, turned or blurred face. */
  score: number;
}

/**
 * The face in a picture as numbers to compare, or null when none is found. Used
 * for both the reference photo and every live check, so the two always read a
 * face the same way.
 */
export async function readFace(source: HTMLVideoElement | HTMLCanvasElement): Promise<FaceReading | null> {
  for (const inputSize of FACE_INPUT_SIZES) {
    const face = await faceapi
      .detectSingleFace(source, new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: FACE_SCORE_THRESHOLD }))
      .withFaceLandmarks()
      .withFaceDescriptor();
    if (face?.descriptor?.length === FACE_EMBEDDING_LENGTH)
      return { embedding: Array.from(face.descriptor), score: face.detection.score };
  }
  return null;
}

/** How far apart two faces are; the same person is under MATCH_THRESHOLD. */
export function faceDistance(a: number[], b: number[]): number {
  return Math.hypot(...a.map((value, i) => value - b[i]));
}

/** Whether a live face is the student's, or null when it's too unclear to say. */
function isSamePerson(reference: number[], face: FaceReading): boolean | null {
  const distance = faceDistance(reference, face.embedding);
  if (face.score >= CLEAR_SCORE) return distance < MATCH_THRESHOLD;
  return distance < UNCLEAR_MATCH_THRESHOLD ? true : null;
}

/** Forget the loaded models, so the next load reads them again (after the saved copy is cleared). */
export function resetFaceModels() {
  modelsLoaded = null;
  lastProgress = null;
}

/**
 * Compares the live video feed against a reference face embedding (from
 * GET /users/me/face-reference) every second, via face-api.js. The last few
 * looks decide together, so one bad frame doesn't flap the UI.
 *
 * Crucially, a tick where no face was confidently detected is NOT evidence of
 * a mismatch — glancing at the lesson content instead of the camera, a blink,
 * a moment of motion blur, all routinely drop below the detector's confidence
 * threshold for a frame or two. Once matched, only a face that's actually
 * *there* and doesn't match blocks the lesson; absence just leaves it as the
 * student left it for a while, then asks to check again. (Whether someone is in frame at all is faceCountDetection's
 * job, not this hook's — see its own blocking notice in lesson-page.tsx.)
 */
export function useFaceRecognition(
  videoRef: RefObject<HTMLVideoElement | null>,
  referenceEmbedding: number[] | null | undefined,
  enabled: boolean,
): { status: FaceRecognitionStatus; readiness: Readiness; retry: () => void } {
  const [status, setStatus] = useState<FaceRecognitionStatus>('loading');
  const { readiness, attempt, retry, track } = useReadiness();
  const [modelsReady, setModelsReady] = useState(false);

  // The models load as soon as the check is on, even before a reference photo
  // exists: the reference-photo capture needs them too.
  useEffect(() => {
    if (!enabled) {
      setModelsReady(false);
      return;
    }
    let cancelled = false;
    track.begin();
    loadFaceModels((progress) => {
      if (!cancelled) track.progress(progress);
    })
      .then((loaded) => {
        if (cancelled) return;
        track.loaded(loaded);
        track.ready();
        setModelsReady(true);
      })
      .catch((error: unknown) => {
        if (!cancelled) track.fail(error);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, attempt, track]);
  // Newest last: whether each recent clear look was the student.
  const looks = useRef<boolean[]>([]);
  const looksSinceMatch = useRef(0);
  const decided = useRef<'matched' | 'mismatched' | null>(null);
  const processingRef = useRef(false);

  useEffect(() => {
    if (!enabled || !referenceEmbedding || !modelsReady) {
      setStatus('loading');
      looks.current = [];
      looksSinceMatch.current = 0;
      decided.current = null;
      return;
    }

    setStatus('no-face');

    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      if (processingRef.current || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) return;
      processingRef.current = true;
      try {
        const face = await readFace(video);
        // No confident detection this tick is not proof of anything: hold the
        // last decision, until it has gone too long without a match.
        const same = face && isSamePerson(referenceEmbedding, face);
        looksSinceMatch.current = same ? 0 : looksSinceMatch.current + 1;
        if (same !== null) looks.current = [...looks.current, same].slice(-LOOKS);
        const matches = looks.current.filter(Boolean).length;
        const mismatches = looks.current.length - matches;
        if (decided.current === 'matched' && looksSinceMatch.current >= MATCH_EXPIRES_LOOKS) {
          decided.current = null;
          looks.current = [];
        } else if (mismatches >= REQUIRED_MISMATCHES) decided.current = 'mismatched';
        else if (matches >= (decided.current === 'mismatched' ? REQUIRED_MATCHES_AFTER_MISMATCH : REQUIRED_MATCHES))
          decided.current = 'matched';
        setStatus(decided.current ?? 'no-face');
      } catch {
        // Transient detection failure — try again next tick.
      } finally {
        processingRef.current = false;
      }
    }, VERIFY_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [enabled, referenceEmbedding, videoRef, modelsReady]);

  return { status, readiness: enabled ? readiness : READY, retry };
}
