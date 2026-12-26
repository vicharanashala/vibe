import { CameraIcon, CircleAlertIcon, CircleCheckIcon, RotateCcwIcon, ScanFaceIcon } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';

import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Spinner } from '@/components/ui/spinner';
import { useUpdateFaceReference } from '@/features/courses/queries';

import { progressPercent, progressText } from '../proctoring/format';
import type { GroupProgress } from '../proctoring/model-loader';
import { useReadiness } from '../proctoring/readiness';

import { loadPhotoCheck, photoProblem, type FaceLook } from './face-photo-check';
import { faceDistance, loadFaceModels, readFace, type FaceReading } from './use-face-recognition';

// One press looks at a few moments of video, so a blink or a blurry frame
// doesn't cost the student another try. Several good ones have to agree, and
// their average is saved: steadier than any single frame.
const CAPTURE_TRIES = 8;
const CAPTURE_GAP_MS = 200;
const GOOD_FRAMES = 3;
const SAME_FACE_DISTANCE = 0.35;
/** How sure the detector must be of the face; dark, backlit or blurred ones score lower. */
const MIN_PHOTO_SCORE = 0.75;
const TIP_INTERVAL_MS = 400;

const UNCLEAR = 'Your face isn’t clear. Put a light in front of you, not behind you, and wipe the camera.';
const HOLD_STILL = 'Hold still and look at the screen, then try again.';

const RULES = ['Sit in good light, facing it', 'Look straight at the screen', 'Keep both eyes open', 'Only you in the picture'];

function snapshot(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * One-time reference-photo capture for faceRecognition: this course needs a
 * face on file before it can tell you apart from anyone else, so it's shown
 * in place of the lesson until one is saved.
 */
export function FaceEnrollment({
  videoRef,
  stream,
  courseId,
  versionId,
  onDone,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  courseId: string;
  versionId: string;
  onDone: () => void;
}) {
  const { readiness, attempt, retry, track } = useReadiness();
  const modelsReady = readiness.state === 'ready';
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What to fix right now, before the photo is taken; undefined until the first look.
  const [tip, setTip] = useState<string | null | undefined>(undefined);
  const lookAt = useRef<((canvas: HTMLCanvasElement) => FaceLook) | null>(null);
  const [captured, setCaptured] = useState<{ dataUrl: string; embedding: number[] } | null>(null);
  const updateFaceReference = useUpdateFaceReference(courseId, versionId);
  const previewRef = useRef<HTMLVideoElement>(null);

  // Retake shows a new preview element, which needs the camera connected again.
  useEffect(() => {
    if (previewRef.current) previewRef.current.srcObject = stream;
  }, [stream, captured]);

  useEffect(() => {
    let cancelled = false;
    track.begin();
    const onProgress = (progress: GroupProgress) => {
      if (!cancelled) track.progress(progress);
    };
    loadFaceModels(onProgress)
      .then(async (loaded) => {
        lookAt.current = await loadPhotoCheck(onProgress);
        if (cancelled) return;
        track.loaded(loaded);
        track.ready();
      })
      .catch((e: unknown) => {
        if (!cancelled) track.fail(e);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, track]);
  const percent = progressPercent(readiness);

  useEffect(() => {
    if (!modelsReady || captured || capturing) return undefined;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || !lookAt.current) return;
      try {
        setTip(photoProblem(lookAt.current(snapshot(video))));
      } catch {
        // Frame not ready — look again next time.
      }
    }, TIP_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [modelsReady, captured, capturing, videoRef]);

  async function capture() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || !lookAt.current) return;
    setCapturing(true);
    setError(null);
    try {
      const good: (FaceReading & { canvas: HTMLCanvasElement })[] = [];
      let problem = HOLD_STILL;
      for (let i = 0; i < CAPTURE_TRIES && good.length < GOOD_FRAMES; i++) {
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, CAPTURE_GAP_MS));
        const canvas = snapshot(video);
        const found = photoProblem(lookAt.current(canvas));
        const reading = found ? null : await readFace(canvas);
        if (!reading || reading.score < MIN_PHOTO_SCORE) {
          problem = found ?? UNCLEAR;
          continue;
        }
        if (good.some((other) => faceDistance(other.embedding, reading.embedding) > SAME_FACE_DISTANCE)) {
          problem = HOLD_STILL;
          good.length = 0;
        }
        good.push({ ...reading, canvas });
      }
      if (good.length < GOOD_FRAMES) {
        setError(problem);
        return;
      }
      const best = good.reduce((a, b) => (b.score > a.score ? b : a));
      setCaptured({
        dataUrl: best.canvas.toDataURL('image/jpeg', 0.9),
        embedding: best.embedding.map((_, i) => good.reduce((sum, g) => sum + g.embedding[i], 0) / good.length),
      });
    } catch {
      setError('Couldn’t process that photo. Please try again.');
    } finally {
      setCapturing(false);
    }
  }

  function save() {
    if (!captured) return;
    updateFaceReference.mutate(
      { profileImage: captured.dataUrl, faceEmbedding: captured.embedding },
      { onSuccess: onDone },
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-primary/15 text-primary">
        <ScanFaceIcon className="size-6" aria-hidden />
      </span>
      <h1 className="font-aleo text-2xl tracking-tight">Add a reference photo</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        This lesson checks that it’s really you on camera. We need one clear photo on file first — it stays on your account and is
        only compared locally in your browser, never uploaded anywhere else.
      </p>

      {captured ? (
        <>
          <img src={captured.dataUrl} alt="Captured reference" className="mt-6 aspect-square w-56 rounded-2xl border border-border object-cover" />
          {updateFaceReference.isError && <p className="mt-3 text-sm text-destructive">Couldn’t save your photo. Please try again.</p>}
          <div className="mt-5 flex gap-2">
            <Button variant="outline" onClick={() => setCaptured(null)} disabled={updateFaceReference.isPending}>
              <RotateCcwIcon className="size-4" aria-hidden /> Retake
            </Button>
            <Button onClick={save} disabled={updateFaceReference.isPending}>
              {updateFaceReference.isPending && <Spinner className="size-4" />}
              Use this photo
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="relative mt-6 aspect-square w-56 overflow-hidden rounded-2xl border border-border bg-muted">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption -- live self-view, not a media player */}
            <video ref={previewRef} autoPlay playsInline muted className="h-full w-full -scale-x-100 object-cover" />
          </div>
          {modelsReady && (
            <p
              aria-live="polite"
              className={`mt-4 flex min-h-10 items-center gap-2 text-left text-sm font-medium ${tip === null ? 'text-primary' : 'text-amber-600'}`}
            >
              {tip === null ? <CircleCheckIcon className="size-4 shrink-0" aria-hidden /> : <CircleAlertIcon className="size-4 shrink-0" aria-hidden />}
              {capturing ? 'Hold still…' : tip === null ? 'Looks good. Hold still and take the photo.' : (tip ?? 'Looking for your face…')}
            </p>
          )}
          {error && !capturing && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              Photo not taken. {error}
            </p>
          )}
          <ul className="mt-3 w-full max-w-64 list-disc space-y-1 pl-5 text-left text-xs text-muted-foreground">
            {RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          {readiness.state === 'failed' ? (
            <div className="mt-4 flex flex-col items-center gap-2">
              <p className="text-sm text-destructive">Couldn’t load face recognition: {readiness.error}</p>
              <Button variant="outline" onClick={retry}>
                <RotateCcwIcon className="size-4" aria-hidden /> Try again
              </Button>
            </div>
          ) : (
            !modelsReady && (
              <div className="mt-4 w-56 text-left" aria-live="polite">
                <p className="text-xs text-muted-foreground">
                  {readiness.state === 'downloading' || readiness.state === 'stalled'
                    ? `Downloading face recognition: ${progressText(readiness)}${percent === null ? '' : ` · ${percent}%`}`
                    : readiness.fromCache
                      ? 'Face recognition saved on this device, starting…'
                      : 'Getting face recognition ready…'}
                </p>
                {readiness.state === 'downloading' && (
                  <Progress className="mt-1.5" value={percent} aria-label="Face recognition download" />
                )}
              </div>
            )
          )}
          <Button className="mt-6" size="lg" onClick={capture} disabled={!modelsReady || capturing}>
            {capturing || !modelsReady ? <Spinner className="size-4" /> : <CameraIcon className="size-4" aria-hidden />}
            {modelsReady ? 'Capture photo' : 'Loading…'}
          </Button>
        </>
      )}
    </div>
  );
}
