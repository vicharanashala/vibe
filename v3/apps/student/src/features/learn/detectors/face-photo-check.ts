import { facePhotoAssets } from '../proctoring/assets';
import { simdSupported } from '../proctoring/browser';
import { loadAssets, type GroupProgress } from '../proctoring/model-loader';

/** What the camera sees of the student. Lengths are fractions of the picture, angles are degrees. */
export interface FaceLook {
  /** How bright the brightest parts of the picture are, 0-255. Not the face itself: that would reject darker skin in good light. */
  light: number;
  faces: number;
  height: number;
  left: number;
  right: number;
  turn: number;
  nod: number;
  tilt: number;
  /** 0 (open) to 1 (closed); the more open eye. */
  eyesClosed: number;
  lookingSideways: number;
  lookingDown: number;
}

/**
 * The one thing to fix before this can be a reference photo, or null when it's
 * good. Every later check compares against this photo, and in a dark or
 * turned one other people look more like the student.
 */
export function photoProblem(look: FaceLook): string | null {
  if (look.light < 135) return 'It’s too dark. Turn on a light or sit facing a window.';
  if (look.faces === 0) return 'We can’t see your face. Sit in front of the camera.';
  if (look.faces > 1) return 'Only you should be in the picture. Ask others to move away.';
  if (look.height < 0.3) return 'Come closer to the camera.';
  if (look.height > 0.85) return 'Move back a little, so your whole face fits.';
  // The preview shows the middle square of the picture.
  if (look.left < 0.13 || look.right > 0.87) return 'Move to the middle of the picture.';
  if (Math.abs(look.turn) > 15) return 'Turn your face straight towards the screen.';
  if (Math.abs(look.tilt) > 15) return 'Hold your head upright.';
  if (look.eyesClosed > 0.5) return 'Open your eyes and look at the screen.';
  if (Math.abs(look.nod) > 20) return 'Keep your face level, not tipped up or down.';
  if (look.lookingSideways > 0.6 || look.lookingDown > 0.6) return 'Look at the screen, not away from it.';
  return null;
}

/** The parts of MediaPipe's face landmarker used here; it's loaded at run time, not installed. */
interface Landmarker {
  detect: (image: HTMLCanvasElement) => {
    faceLandmarks: { x: number; y: number }[][];
    faceBlendshapes: { categories: { categoryName: string; score: number }[] }[];
    facialTransformationMatrixes: { data: number[] }[];
  };
}
interface VisionLibrary {
  FaceLandmarker: { createFromOptions: (files: object, options: object) => Promise<Landmarker> };
}

const DEGREES = 180 / Math.PI;

function pictureLight(canvas: HTMLCanvasElement): number {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const levels: number[] = [];
  for (let i = 0; i < data.length; i += 64) levels.push(0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]);
  levels.sort((a, b) => a - b);
  return levels[Math.floor(levels.length * 0.95)] ?? 0;
}

function describeLook(landmarker: Landmarker, canvas: HTMLCanvasElement): FaceLook {
  const found = landmarker.detect(canvas);
  const look: FaceLook = {
    light: pictureLight(canvas),
    faces: found.faceLandmarks.length,
    height: 0, left: 0, right: 1, turn: 0, nod: 0, tilt: 0, eyesClosed: 0, lookingSideways: 0, lookingDown: 0,
  };
  if (look.faces === 0) return look;
  const xs = found.faceLandmarks[0].map((p) => p.x);
  const ys = found.faceLandmarks[0].map((p) => p.y);
  const score = Object.fromEntries(found.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
  // Column by column, so m[8..10] is where the face points.
  const m = found.facialTransformationMatrixes[0].data;
  return {
    ...look,
    height: Math.max(...ys) - Math.min(...ys),
    left: Math.min(...xs),
    right: Math.max(...xs),
    turn: Math.atan2(-m[2], Math.hypot(m[0], m[1])) * DEGREES,
    nod: Math.atan2(m[6], m[10]) * DEGREES,
    tilt: Math.atan2(m[1], m[0]) * DEGREES,
    eyesClosed: Math.min(score.eyeBlinkLeft, score.eyeBlinkRight),
    lookingSideways: Math.max(
      (score.eyeLookInLeft + score.eyeLookOutRight) / 2,
      (score.eyeLookOutLeft + score.eyeLookInRight) / 2,
    ),
    lookingDown: (score.eyeLookDownLeft + score.eyeLookDownRight) / 2,
  };
}

let checker: Promise<(canvas: HTMLCanvasElement) => FaceLook> | null = null;

/** Loads what checks a reference photo. Only for taking one, so most students never download it. */
export function loadPhotoCheck(onProgress?: (progress: GroupProgress) => void): Promise<(canvas: HTMLCanvasElement) => FaceLook> {
  checker ??= (async () => {
    const assets = facePhotoAssets(simdSupported());
    const { files } = await loadAssets(assets, onProgress);
    const blobUrl = (bytes: Uint8Array<ArrayBuffer>, type: string) => URL.createObjectURL(new Blob([bytes], { type }));
    let library: VisionLibrary;
    try {
      library = await import(/* @vite-ignore */ blobUrl(files.library, 'text/javascript'));
    } catch {
      // Some browsers refuse to import a module from a blob URL: use the same pinned file from the CDN.
      library = await import(/* @vite-ignore */ assets.find((a) => a.id === 'library')!.url);
    }
    const landmarker = await library.FaceLandmarker.createFromOptions(
      { wasmLoaderPath: blobUrl(files['wasm-loader'], 'text/javascript'), wasmBinaryPath: blobUrl(files['wasm-binary'], 'application/wasm') },
      {
        baseOptions: { modelAssetBuffer: files.model, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 2,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      },
    );
    return (canvas: HTMLCanvasElement) => describeLook(landmarker, canvas);
  })().catch((error: unknown) => {
    checker = null;
    throw error;
  });
  return checker;
}
