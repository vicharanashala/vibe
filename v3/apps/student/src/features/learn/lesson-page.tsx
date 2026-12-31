import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ApiError, unwrap } from '@vibe/api';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  AudioLinesIcon,
  BadgeCheckIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  HandIcon,
  InfoIcon,
  LockIcon,
  MonitorIcon,
  ScanFaceIcon,
  ShieldAlertIcon,
  StethoscopeIcon,
  UserCheckIcon,
  XIcon,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { RichContent } from '@/components/rich-content';
import { FeedbackFormFields } from '@/features/feedback/feedback-form';
import { StudyFeedbackForm, type PreviousLessonLink } from '@/features/feedback/study-feedback';
import {
  answerable,
  fieldName,
  isAnswered,
  schemaToFields,
  toSubmission,
  validate,
  type FormValues,
} from '@/features/feedback/form-schema';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { itemTypeMeta, ProgressBar } from '@/features/courses/course-ui';
import {
  courseKeys,
  useCourseVersion,
  useSectionItems,
  useCurrentPath,
  useEnrollments,
  useEthicsConsent,
  useFaceReference,
  useProgressPercentage,
  type CourseVersion,
  type CurrentPath,
  type SectionItem,
} from '@/features/courses/queries';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

import {
  CameraBubble,
  CameraPreview,
  useCameraPresence,
} from './camera-presence';
import { ConsentGate } from './consent-gate';
import { useBlurDetector } from './detectors/use-blur-detector';
import { FaceEnrollment } from './detectors/face-enrollment';
import { useFaceCountDetector } from './detectors/use-face-count-detector';
import { useFaceRecognition } from './detectors/use-face-recognition';
import { useGestureDetector } from './detectors/use-gesture-detector';
import { useThumbsUpChallenge } from './detectors/use-thumbs-up-challenge';
import { useVoiceDetector } from './detectors/use-voice-detector';
import {
  heartbeat,
  isDetectorEnabled,
  isProctored,
  startItem,
  toSeconds,
  unsupportedDetectors,
  learnKeys,
  useCompleteItem,
  useCourseSettings,
  useLesson,
  useStudyQuizResults,
  youtubeId,
  type DetectorSetting,
  type LessonItem,
  type LessonRef,
} from './queries';
import { TRACKS, forcedTrack, syllabusForTrack, useCourseTrack, useFlatSyllabus, type Track } from './tracks';
import { usePrimaryTouch } from '@/hooks/use-primary-touch';
import {
  contentLockRefusal,
  lockedLevelName,
  type LockedLevel,
} from '@/features/content-lock/content-lock';
import {
  courseModeOf,
  studyModeLevel,
  studyModeRefusal,
  type StudyModeSource,
} from '@/features/study-mode/study-mode';
import { QuizRunner } from './quiz';
import {
  useIncidentReporter,
  type IncidentReportTarget,
  type ReportedIncident,
} from './incident-reporter';
import { useAfterPracticeSubmit, useAfterQuizSubmit } from './quiz-api';
import { isLinearCourse, isOrderLocked } from './linear-progression';
import { findNextLesson, type NextLesson } from './next-lesson';
import { MODEL_CHECK_LABELS } from './proctoring/assets';
import { DiagnosticsDialog } from './proctoring/diagnostics-view';
import {
  answeredOn,
  myFeedbackKey,
  useMyFeedback,
} from '@/features/feedback/my-feedback';
import { fixActions } from './proctoring/fix-actions';
import { deviceEntries, modelEntry, ProctoringSetup, type SetupEntry } from './proctoring/proctoring-setup';
import { YouTubePlayer } from './youtube-player';
import { useStudyViewRecorder } from './use-study-view-recorder';

const HEARTBEAT_MS = 30_000;
const VIEWABLE = new Set(['VIDEO', 'BLOG', 'FEEDBACK']);
/** The backend's reply when a linear-progression course is opened out of order. */
const OUT_OF_ORDER = /do not match current progress/i;

type LessonProps = LessonRef & { track: Track };

export function LessonPage({ track, ...ref }: LessonProps) {
  // Strict mode is PC-only. On a touch device it never makes a strict read
  // (which can move the progress pointer); a study read only tells us whether
  // study mode can be offered instead.
  const touch = usePrimaryTouch();
  const strictOnTouch = track === 'green' && touch;
  const lesson = useLesson(ref, track === 'blue' || strictOnTouch ? 'study' : undefined);
  const consent = useEthicsConsent(ref.courseId, ref.versionId);
  const percentage = useProgressPercentage(ref.courseId, ref.versionId);
  // The green track saves progress, which only exists for STUDENT
  // enrollments (the backend never creates a Progress record for any other
  // role) — an instructor opening a green lesson hit a raw "Progress not
  // found" 404 the moment it tried to start the item.
  const enrollments = useEnrollments('active');
  const enrollmentRole = enrollments.data?.enrollments.find(
    (e) => e.courseVersionId === ref.versionId,
  )?.role;
  const [, rememberTrack] = useCourseTrack(ref.versionId);
  useEffect(() => rememberTrack(track), [track, rememberTrack]);

  const progress = percentage.data?.percentCompleted ?? 0;
  const frame = (body: ReactNode, hideTrackSwitch = false) => (
    <LessonFrame
      lessonRef={ref}
      track={track}
      title={lesson.data?.name}
      progress={progress}
      hideTrackSwitch={hideTrackSwitch}
    >
      {body}
    </LessonFrame>
  );

  const loading = lesson.isPending || consent.isPending || enrollments.isPending;
  useLessonLoading(loading);
  if (loading) {
    return frame(
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-10">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="aspect-video w-full rounded-2xl" />
      </div>,
    );
  }
  // A lock comes before everything else, on any device. A quiz already on screen
  // keeps running when its refetch is refused, so an attempt started before the
  // lock can finish; it can't start a new one (QuizRunner handles that refusal).
  const lockRefusal = lesson.isError ? contentLockRefusal(lesson.error) : undefined;
  const quizOnScreen = !!lockRefusal && lesson.data?.type === 'QUIZ';
  if (lockRefusal && !quizOnScreen) {
    // Locked in both modes, so switching wouldn't help.
    return frame(<ContentLockedLesson lessonRef={ref} source={lockRefusal.source} />, true);
  }
  // A strict link to a study-only lesson: a short notice, before anything that
  // could start tracking or proctoring (the read itself moves nothing).
  if (track === 'green' && lesson.isSuccess && lesson.data.strictMode?.enabled === false && lesson.data.studyMode?.allowed !== false) {
    return frame(<StudyOnlyLesson lessonRef={ref} />, true);
  }
  if (strictOnTouch) {
    return frame(
      <ContinueOnComputer
        lessonRef={ref}
        studyAllowed={lesson.isSuccess && lesson.data.studyMode?.allowed !== false}
        isQuiz={lesson.data?.type === 'QUIZ'}
      />,
    );
  }
  const refusal = lesson.isError && !quizOnScreen ? studyModeRefusal(lesson.error) : undefined;
  if (refusal?.kind === 'disabled')
    return frame(<StudyModeDisabled lessonRef={ref} source={refusal.source} />);
  if (refusal?.kind === 'quiz') return frame(<StrictOnlyQuiz lessonRef={ref} />);
  // In linear courses the backend refuses strict reads of lessons the student hasn't reached (403).
  if (lesson.isError && !quizOnScreen) {
    return frame(
      lesson.error instanceof ApiError && lesson.error.status === 403 ? (
        <LockedLesson lessonRef={ref} track={track} />
      ) : (
        <Notice title="We couldn’t open this lesson" lessonRef={ref}>
          {lesson.error.message}
        </Notice>
      ),
    );
  }
  if (!consent.data?.signed)
    return frame(
      <ConsentGate courseId={ref.courseId} versionId={ref.versionId} />,
    );

  const item = lesson.data!;
  // Students' study reads are refused by the backend where study mode is off;
  // instructors' aren't, so that case is caught here too.
  if (track === 'blue' && item.studyMode?.allowed === false)
    return frame(<StudyModeDisabled lessonRef={ref} source={item.studyMode.source} />);
  if (!VIEWABLE.has(item.type) && item.type !== 'QUIZ') {
    return frame(
      <Notice
        title={`${itemTypeMeta(item.type).label} lessons aren’t available here yet`}
        lessonRef={ref}
      >
        {track === 'blue'
          ? 'Study mode is for watching, reading and practising quizzes. Assessments are taken in strict mode on a computer.'
          : 'This version of the app can open videos and readings so far.'}
      </Notice>,
    );
  }

  if (track === 'blue' && item.type === 'QUIZ')
    return <BlueQuiz key={ref.itemId} lessonRef={ref} item={item} progress={progress} />;
  if (track === 'blue')
    return (
      <BlueLesson
        key={ref.itemId}
        lessonRef={ref}
        item={item}
        progress={progress}
      />
    );

  // Green track saves progress, which doesn't exist for a non-student
  // enrollment (e.g. an instructor) — only the blue track (no progress saved) works for them.
  if (enrollmentRole && enrollmentRole !== 'STUDENT') {
    return frame(
      <Notice title="Strict-mode progress isn’t available here" lessonRef={ref}>
        You’re enrolled on this course as {enrollmentRole.toLowerCase()}, not a
        student, so strict mode’s progress tracking doesn’t apply to you.
        Switch to study mode to study this lesson.
      </Notice>,
    );
  }

  // Green: never run a proctored lesson without every one of its enabled detectors
  // (more are ported over time; see SUPPORTED_DETECTORS in queries.ts).
  const unsupported = unsupportedDetectors(item.proctoringDetectors);
  if (unsupported.length > 0) {
    return frame(
      <Notice
        title="This lesson is proctored"
        icon={<ShieldAlertIcon aria-hidden />}
        lessonRef={ref}
      >
        This lesson requires {unsupported.length === 1 ? 'a check' : 'checks'} (
        {unsupported.map((d) => d.detectorName).join(', ')}) that{' '}
        {unsupported.length === 1 ? "isn't" : "aren't"} available in this
        version of the app yet. You can still study it in study mode.
      </Notice>,
    );
  }
  return (
    <GreenGate
      key={ref.itemId}
      lessonRef={ref}
      item={item}
      progress={progress}
    />
  );
}

/**
 * Green track: in a linear course, one lesson at a time, in order (the same
 * rule the backend applies). When the course turns linear progression off,
 * any lesson opens.
 */
function GreenGate({
  lessonRef: ref,
  item,
  progress,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
}) {
  const path = useCurrentPath(ref.courseId, ref.versionId);
  const settings = useCourseSettings(ref.courseId, ref.versionId);
  // Wait for both, so neither the lesson nor the locked screen flashes first.
  const pending = path.isPending || settings.isPending;
  const isLocked =
    !pending &&
    isOrderLocked({
      linear: isLinearCourse(settings.data),
      alreadyDone: Boolean(item.isAlreadyWatched),
      itemId: ref.itemId,
      currentItemId: path.data?.item?.id,
    });
  // Hooks must run unconditionally — don't gate this call behind the early
  // returns below. Instead it takes its own `enabled` flag, so a lesson that's
  // still loading or locked never opens the camera for content it isn't showing.
  useLessonLoading(pending);
  const blocked = useProctoredLesson(
    ref.itemId,
    item.proctoringDetectors,
    !pending && !isLocked,
  );

  if (pending)
    return (
      <LessonFrame
        lessonRef={ref}
        track="green"
        title={item.name}
        progress={progress}
      >
        <Skeleton className="mx-auto mt-10 h-64 w-full max-w-3xl" />
      </LessonFrame>
    );
  if (isLocked) {
    return (
      <LessonFrame
        lessonRef={ref}
        track="green"
        title={item.name}
        progress={progress}
      >
        <LockedLesson lessonRef={ref} track="green" />
      </LessonFrame>
    );
  }

  return (
    <>
      {/* blocked only dims/disables interaction here — it does NOT stop playback on
          its own. Video pausing is wired explicitly (GreenLesson's `paused={blocked}`)
          precisely so a blocked lesson can't just keep playing to completion behind
          the overlay. */}
      <div
        className={cn(blocked && 'pointer-events-none select-none blur-sm')}
        aria-hidden={blocked}
      >
        {item.type === 'QUIZ' ? (
          <GreenQuiz lessonRef={ref} item={item} progress={progress} />
        ) : item.type === 'FEEDBACK' ? (
          <GreenFeedback lessonRef={ref} item={item} progress={progress} />
        ) : (
          <GreenLesson
            lessonRef={ref}
            item={item}
            progress={progress}
            blocked={blocked}
          />
        )}
      </div>
    </>
  );
}

interface ProctoredLesson {
  itemId: string;
  detectors: DetectorSetting[] | undefined;
}

interface ProctoringSessionValue {
  /** The lesson the checks currently apply to; null between lessons. */
  openItemId: string | null;
  blocked: boolean;
  open: (lesson: ProctoredLesson) => void;
  /** The lesson closed: hold the camera and checks for the next one. */
  close: () => void;
  /** Whether the next lesson is still loading: however long that takes, the camera stays on. */
  setLoading: (loading: boolean) => void;
}

const ProctoringSessionContext = createContext<ProctoringSessionValue | null>(
  null,
);

/** How long the camera stays on once it's clear the next lesson isn't opening. */
const BETWEEN_LESSONS_MS = 10_000;

/**
 * One sitting of a course in strict mode. It sits above the lesson page, which
 * remounts for every lesson, so moving to the next lesson keeps the camera,
 * microphone, loaded checks and face match instead of starting them all again.
 * Leaving the lessons (or switching to study mode) unmounts it, which turns
 * everything off; so does opening a lesson that has no checks.
 */
export function ProctoringSession({
  courseId,
  versionId,
  children,
}: {
  courseId: string;
  versionId: string;
  children: ReactNode;
}) {
  // The last lesson opened. Kept between lessons, so its checks stay running.
  const [lesson, setLesson] = useState<ProctoredLesson | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const { blocked, overlay } = useProctoring(
    lesson,
    isOpen,
    courseId,
    versionId,
  );

  const open = useCallback((next: ProctoredLesson) => {
    setLesson(next);
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);

  // The next lesson never opened (it's locked, failed to load, or needs
  // something first). Not at once: the locked screen can show for a moment on
  // the way to a lesson that does open.
  useEffect(() => {
    if (isOpen || loading || !lesson) return undefined;
    const id = window.setTimeout(() => setLesson(null), BETWEEN_LESSONS_MS);
    return () => window.clearTimeout(id);
  }, [isOpen, loading, lesson]);

  const openItemId = isOpen && lesson ? lesson.itemId : null;
  const value = useMemo(
    () => ({ openItemId, blocked, open, close, setLoading }),
    [openItemId, blocked, open, close],
  );
  return (
    <ProctoringSessionContext.Provider value={value}>
      {children}
      {overlay}
    </ProctoringSessionContext.Provider>
  );
}

/** Tells the session this lesson is still loading, so the camera isn't turned off meanwhile. */
function useLessonLoading(loading: boolean) {
  const setLoading = useContext(ProctoringSessionContext)?.setLoading;
  useLayoutEffect(() => {
    if (!loading || !setLoading) return undefined;
    setLoading(true);
    return () => setLoading(false);
  }, [loading, setLoading]);
}

/**
 * Applies the session's checks to this lesson while it's open. Returns whether
 * the lesson is blocked, so the caller can both dim the UI and pause playback.
 */
function useProctoredLesson(
  itemId: string,
  detectors: DetectorSetting[] | undefined,
  /** False while it's still loading or locked: the camera is never turned on for that. */
  ready: boolean,
): boolean {
  const session = useContext(ProctoringSessionContext);
  if (!session)
    throw new Error('Strict lessons must be inside a ProctoringSession');
  const { openItemId, blocked, open, close } = session;
  // Layout effects, so the lesson is never painted before its checks apply.
  useLayoutEffect(() => {
    if (ready) open({ itemId, detectors });
  }, [ready, itemId, detectors, open]);
  useLayoutEffect(() => close, [close]);
  return openItemId === itemId ? blocked : isProctored(detectors);
}

/** Files incidents under one lesson; keyed by lesson, so each one reports afresh. */
function IncidentReporter({
  target,
  videoRef,
  active,
  enabled,
}: {
  target: IncidentReportTarget;
  videoRef: RefObject<HTMLVideoElement | null>;
  active: Partial<Record<ReportedIncident, boolean>>;
  enabled: boolean;
}) {
  useIncidentReporter(target, videoRef, active, enabled);
  return null;
}

/**
 * Runs every proctoring detector this build supports for a strict-mode
 * session. Detectors not in SUPPORTED_DETECTORS (queries.ts) never reach here
 * — LessonPage already blocked the lesson for those. Returns `blocked` and
 * `overlay` (the camera bubble / block notices / enrollment dialog to render
 * alongside, not inside, the dimmed content).
 */
function useProctoring(
  /** The open lesson, or the last one while the next loads. */
  lesson: ProctoredLesson | null,
  /** False between lessons: the checks keep running, but nothing is shown or reported. */
  isOpen: boolean,
  courseId: string,
  versionId: string,
): { blocked: boolean; overlay: ReactNode } {
  const enabled = lesson !== null;
  const detectors = lesson?.detectors;
  const needsCamera = enabled && isDetectorEnabled(detectors, 'cameraMic');
  const needsRightClickBlock =
    isOpen && isDetectorEnabled(detectors, 'rightClickDisabled');
  const needsBlur = enabled && isDetectorEnabled(detectors, 'blurDetection');
  const needsGesture =
    enabled && isDetectorEnabled(detectors, 'handGestureDetection');
  const needsVoice = enabled && isDetectorEnabled(detectors, 'voiceDetection');
  const needsFaceCount =
    enabled && isDetectorEnabled(detectors, 'faceCountDetection');
  const needsFaceRecognition =
    enabled && isDetectorEnabled(detectors, 'faceRecognition');
  // Every detector below needs a live camera feed to analyse, even on courses
  // that didn't separately turn the cameraMic detector on.
  const needsCameraStream =
    needsCamera ||
    needsBlur ||
    needsGesture ||
    needsVoice ||
    needsFaceCount ||
    needsFaceRecognition;
  const camera = useCameraPresence({ audio: true, enabled: needsCameraStream });
  const cameraReady = camera.state === 'on';

  // A hidden video element feeds the frame-capture loops below — separate
  // from CameraBubble's own self-view video, which isn't exposed as a ref.
  const captureRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = captureRef.current;
    if (!video) return;
    video.srcObject = camera.stream;
    // Chrome never autoplays a muted video that isn't rendered, and an unplayed
    // one only ever gives black frames. So it's kept rendered (see its class
    // below) and started here rather than left to autoplay.
    if (camera.stream) void video.play()?.catch(() => undefined);
  }, [camera.stream]);

  const isBlurry = useBlurDetector(captureRef, needsBlur && cameraReady);
  // Model downloads start as soon as a check is on, alongside the camera prompt;
  // each check only analyses frames once the camera is live.
  const gestureCheck = useGestureDetector(captureRef, needsGesture);
  useThumbsUpChallenge(gestureCheck.gesture, needsGesture && cameraReady);
  const voice = useVoiceDetector(cameraReady ? camera.stream : null, needsVoice);
  const isSpeaking = voice.isSpeaking;
  const faceCountCheck = useFaceCountDetector(captureRef, needsFaceCount);
  const faceCount = cameraReady ? faceCountCheck.faceCount : null;

  // Read once for the session, through the first lesson that needs it: a new
  // copy for every lesson would restart the match.
  const referenceItem = useRef<string | undefined>(undefined);
  if (!needsFaceRecognition) referenceItem.current = undefined;
  else referenceItem.current ??= lesson?.itemId;
  const faceReference = useFaceReference(
    courseId,
    versionId,
    referenceItem.current,
    needsFaceRecognition,
  );
  // If it couldn't be read, try again with each lesson.
  const { isError: referenceFailed, refetch: refetchReference } = faceReference;
  const openItemId = isOpen ? lesson?.itemId : undefined;
  useEffect(() => {
    if (openItemId && referenceFailed) void refetchReference();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per lesson, not on every failure
  }, [openItemId]);
  const referenceEmbedding = needsFaceRecognition
    ? faceReference.data?.faceEmbedding
    : undefined;
  const faceRecognition = useFaceRecognition(
    captureRef,
    referenceEmbedding,
    needsFaceRecognition,
  );
  const recognitionStatus = faceRecognition.status;

  // Recorded for the course team (with a still photo, as the consent form says).
  const incidents = {
    NO_FACE: needsFaceCount && faceCount === 0,
    MULTIPLE_FACES: needsFaceCount && faceCount !== null && faceCount > 1,
    BLUR_DETECTION: needsBlur && isBlurry,
    VOICE_DETECTION: needsVoice && isSpeaking,
    FACE_RECOGNITION:
      needsFaceRecognition && recognitionStatus === 'mismatched',
  };
  const [retakingReference, setRetakingReference] = useState(false);
  // Leaving the lesson drops a half-done retake, as the session outlives it.
  useEffect(() => () => setRetakingReference(false), [openItemId]);

  useEffect(() => {
    if (!needsRightClickBlock) return;
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', onContextMenu);
    return () => document.removeEventListener('contextmenu', onContextMenu);
  }, [needsRightClickBlock]);

  useEffect(() => {
    if (!needsBlur) return;
    if (isBlurry) {
      toast.warning('Your camera view looks blurry', {
        id: 'blur-warning',
        description: 'Make sure your camera lens is clean and you’re in focus.',
        duration: Infinity,
      });
    } else {
      toast.dismiss('blur-warning');
    }
  }, [isBlurry, needsBlur]);

  useEffect(() => {
    if (!needsVoice) return;
    if (isSpeaking) {
      toast.message('Voice detected', {
        id: 'voice-warning',
        description: 'Keep your surroundings quiet during this lesson.',
      });
    } else {
      toast.dismiss('voice-warning');
    }
  }, [isSpeaking, needsVoice]);

  // Face recognition needs a saved reference before it can run at all.
  const needsEnrollment =
    needsFaceRecognition &&
    faceReference.isSuccess &&
    !faceReference.data.faceEmbedding;
  const showEnrollment = needsEnrollment || retakingReference;

  let blockNotice: {
    title: string;
    message: string;
    showRetake?: boolean;
  } | null = null;
  if (needsFaceCount && faceCount !== null && faceCount !== 1) {
    blockNotice =
      faceCount === 0
        ? {
            title: 'No face detected',
            message: 'Make sure your face is clearly visible to the camera.',
          }
        : {
            title: 'Multiple faces detected',
            message:
              'Only one person should be visible to the camera during this lesson.',
          };
  } else if (
    needsFaceRecognition &&
    !showEnrollment &&
    faceReference.data?.faceEmbedding &&
    recognitionStatus !== 'matched'
  ) {
    blockNotice =
      recognitionStatus === 'mismatched'
        ? {
            title: 'Face doesn’t match',
            message:
              'We couldn’t confirm this is you. Make sure you’re well-lit and facing the camera, or add a new reference photo.',
            showRetake: true,
          }
        : {
            title: 'Checking it’s you…',
            message: 'Face the camera directly in good light.',
          };
  }

  // The setup checklist: camera, microphone and every model the lesson's checks need.
  const modelChecks = [
    { on: needsFaceCount, id: 'faceCount', check: faceCountCheck, icon: <ScanFaceIcon /> },
    { on: needsFaceRecognition, id: 'faceRecognition', check: faceRecognition, icon: <UserCheckIcon /> },
    { on: needsGesture, id: 'gesture', check: gestureCheck, icon: <HandIcon /> },
    { on: needsVoice, id: 'voice', check: voice, icon: <AudioLinesIcon /> },
  ] as const;
  const setupEntries: SetupEntry[] = needsCameraStream
    ? [
        ...deviceEntries(camera, true),
        ...modelChecks
          .filter((m) => m.on)
          .map((m) => ({
            ...modelEntry(m.id, MODEL_CHECK_LABELS[m.id], m.check.readiness, m.check.retry),
            icon: m.icon,
          })),
      ]
    : [];
  const setupReady = setupEntries.every((e) => e.state === 'ready');
  // A short "You're all set" moment when a checklist that was shown completes.
  const setupWasShown = useRef(false);
  const [allSet, setAllSet] = useState(false);
  useEffect(() => {
    if (!setupReady) {
      setupWasShown.current = true;
      return undefined;
    }
    if (!setupWasShown.current) return undefined;
    setupWasShown.current = false;
    setAllSet(true);
    const id = window.setTimeout(() => setAllSet(false), 900);
    return () => window.clearTimeout(id);
  }, [setupReady]);
  const restartChecks = () => modelChecks.forEach((m) => m.on && m.check.retry());
  const [diagnosing, setDiagnosing] = useState(false);

  const blocked =
    (needsCameraStream && !cameraReady) ||
    !setupReady ||
    showEnrollment ||
    blockNotice !== null;

  const overlay = (
    <>
      {needsCameraStream && (
        <>
          {/* eslint-disable-next-line jsx-a11y/media-has-caption -- hidden frame source for detectors, not a media player */}
          <video
            ref={captureRef}
            autoPlay
            playsInline
            muted
            data-testid="proctoring-capture"
            className="pointer-events-none fixed bottom-0 left-0 size-px opacity-0"
            aria-hidden="true"
          />
          <CameraBubble stream={camera.stream} />
          {isOpen && lesson && (
            <IncidentReporter
              key={lesson.itemId}
              target={{ courseId, versionId, itemId: lesson.itemId }}
              videoRef={captureRef}
              active={incidents}
              enabled={cameraReady}
            />
          )}
          {isOpen && (!setupReady || allSet) && !diagnosing && (
            <ProctoringSetup
              allSet={setupReady && allSet}
              entries={setupEntries}
              hint="This lesson is proctored and needs your camera and microphone on. Nothing is recorded unless a check flags something; then a still photo is saved for your course team, as in the consent form."
              actions={fixActions(restartChecks)}
              onRunDiagnostics={() => setDiagnosing(true)}
            />
          )}
          <DiagnosticsDialog open={diagnosing} onOpenChange={setDiagnosing} restartChecks={restartChecks} />
        </>
      )}
      {isOpen && setupReady && showEnrollment && (
        <Dialog open>
          <DialogContent
            showCloseButton={false}
            className="h-dvh max-w-none overflow-y-auto rounded-none p-0 sm:max-w-none"
            aria-label="Add a reference photo"
          >
            <FaceEnrollment
              videoRef={captureRef}
              stream={camera.stream}
              courseId={courseId}
              versionId={versionId}
              onDone={() => {
                setRetakingReference(false);
                void faceReference.refetch();
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      {isOpen && setupReady && !showEnrollment && blockNotice && (
        <BlockingNotice
          title={blockNotice.title}
          message={blockNotice.message}
          stream={camera.stream}
          action={
            blockNotice.showRetake
              ? {
                  label: 'Add a new reference photo',
                  onClick: () => setRetakingReference(true),
                }
              : undefined
          }
        />
      )}
    </>
  );

  return { blocked, overlay };
}

/** Blocking notice for a proctoring block once setup is done (setup problems are ProctoringSetup's). */
function BlockingNotice({
  title,
  message,
  action,
  stream,
}: {
  title: string;
  message: string;
  action?: { label: string; onClick: () => void };
  /** Shown as a clear live preview, so the student can see and fix how they appear. */
  stream?: MediaStream | null;
}) {
  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="text-amber-600">
            <ShieldAlertIcon />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        <CameraPreview stream={stream ?? null} />
        {action && (
          <AlertDialogFooter>
            <AlertDialogAction variant="outline" onClick={action.onClick}>
              {action.label}
            </AlertDialogAction>
          </AlertDialogFooter>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** On a lesson already done, how long what's loaded about the course can be used to find the next one. */
const REPLAY_STALE_MS = 5 * 60_000;

/**
 * Opens the lesson after this one. After finishing a lesson that's wherever the
 * backend's progress now points. Replaying a completed lesson doesn't move that
 * pointer (it stays at the furthest lesson, or the last one once the course is
 * done), so then it's the next lesson in course order instead. Passing a quiz that
 * finishes the course puts the pointer back on the first lesson, which counts the
 * same way. With nothing left to open, it goes to the course page.
 */
function useGoToNext(ref: LessonRef, alreadyDone: boolean, isQuiz = false) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const settings = useCourseSettings(ref.courseId, ref.versionId);
  const linear = isLinearCourse(settings.data);
  // Loaded while the student is on the lesson, so Continue doesn't wait for it.
  const { versionId: version, moduleId, sectionId } = ref;
  useCourseVersion(alreadyDone ? version : '');
  useSectionItems(version, moduleId, sectionId, alreadyDone);
  return useCallback(async () => {
    // Shares the request finishing the lesson just started, if there is one. On
    // a lesson already done nothing has moved, so what's loaded will do.
    const staleTime = alreadyDone ? REPLAY_STALE_MS : 0;
    const path = await queryClient.fetchQuery({
      queryKey: courseKeys.currentPath(ref.courseId, ref.versionId),
      staleTime,
      queryFn: async () =>
        unwrap(
          await api.GET(
            '/api/users/progress/courses/{courseId}/versions/{versionId}/current-path',
            {
              params: {
                path: { courseId: ref.courseId, versionId: ref.versionId },
              },
            },
          ),
        ) as unknown as CurrentPath,
    });
    let next: NextLesson | null =
      path?.item && path.module && path.section
        ? {
            moduleId: path.module.id,
            sectionId: path.section.id,
            itemId: path.item.id,
          }
        : null;

    const { versionId } = ref;
    const loadItems = (moduleId: string, sectionId: string) =>
      queryClient.fetchQuery({
        queryKey: courseKeys.sectionItems(versionId, moduleId, sectionId),
        staleTime,
        queryFn: async () =>
          unwrap(
            await api.GET(
              '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items',
              { params: { path: { versionId, moduleId, sectionId } } },
            ),
          ) as unknown as SectionItem[],
      });
    const isCompleted = async ({ moduleId, sectionId, itemId }: NextLesson) =>
      Boolean((await loadItems(moduleId, sectionId)).find((i) => i._id === itemId)?.isCompleted);

    if (alreadyDone || (isQuiz && next && (await isCompleted(next)))) {
      const version = await queryClient.fetchQuery({
        queryKey: courseKeys.version(versionId),
        staleTime: REPLAY_STALE_MS,
        queryFn: async () =>
          unwrap(
            await api.GET('/api/courses/versions/{versionId}', {
              params: { path: { versionId } },
            }),
          ) as unknown as CourseVersion,
      });
      const following = await findNextLesson({
        ref,
        version,
        linear,
        currentItemId: path?.item?.id,
        loadItems,
      });
      if (following) {
        next = following;
      } else if (next && (await isCompleted(next))) {
        // Nothing after this one: go back only for a lesson still to be done.
        next = null;
      }
    }

    if (next && next.itemId !== ref.itemId) {
      await navigate({
        to: '/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId',
        params: {
          courseId: ref.courseId,
          versionId: ref.versionId,
          ...next,
        },
        search: { track: 'green' },
      });
    } else {
      if (!path?.item)
        toast.success('You’ve finished every lesson in this course.');
      await navigate({
        to: '/courses/$courseId/$versionId',
        params: { courseId: ref.courseId, versionId: ref.versionId },
      });
    }
  }, [alreadyDone, isQuiz, linear, navigate, queryClient, ref]);
}

/** Green-track quiz: the attempt's submission grades it and advances progress when passed. */
function GreenQuiz({
  lessonRef: ref,
  item,
  progress,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
}) {
  const navigate = useNavigate();
  const goToNext = useGoToNext(ref, Boolean(item.isAlreadyWatched), true);
  const refresh = useAfterQuizSubmit();
  const watchItem = useRef<Promise<string> | null>(null);
  const [answering, setAnswering] = useState(false);
  const [lockedBy, setLockedBy] = useState<LockedLevel | null>(null);

  // Already-passed quizzes can be retaken for practice without touching progress.
  const ensureWatchItem = useCallback(async () => {
    if (item.isAlreadyWatched) return undefined;
    watchItem.current ??= startItem(ref);
    return watchItem.current;
  }, [item.isAlreadyWatched, ref]);

  if (lockedBy) {
    return (
      <LessonFrame lessonRef={ref} track="green" title={item.name} progress={progress} hideTrackSwitch>
        <ContentLockedLesson lessonRef={ref} source={lockedBy} />
      </LessonFrame>
    );
  }

  return (
    <LessonFrame
      lessonRef={ref}
      track="green"
      title={item.name}
      progress={progress}
      exitWarning={
        answering
          ? 'Your answers haven’t been submitted yet, so they’ll be lost. This attempt has already started and counts towards your attempt limit.'
          : undefined
      }
    >
      <QuizRunner
        onAnsweringChange={setAnswering}
        lessonRef={ref}
        item={item}
        ensureWatchItem={ensureWatchItem}
        onLocked={setLockedBy}
        onPassed={async () => {
          await refresh();
          await goToNext();
        }}
        onExit={() =>
          navigate({
            to: '/courses/$courseId/$versionId',
            params: { courseId: ref.courseId, versionId: ref.versionId },
          })
        }
      />
    </LessonFrame>
  );
}

/**
 * Study-mode quiz: a practice attempt on any device, with no proctoring and no
 * camera. It never uses strict attempts or moves strict progress, the current
 * lesson or strict quiz state: a submission refreshes study progress only.
 */
function BlueQuiz({
  lessonRef: ref,
  item,
  progress,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
}) {
  const navigate = useNavigate();
  const afterPractice = useAfterPracticeSubmit(ref.courseId, ref.versionId);
  const results = useStudyQuizResults(ref.courseId, ref.versionId);
  const [answering, setAnswering] = useState(false);
  const [lockedBy, setLockedBy] = useState<LockedLevel | null>(null);
  const exit = () =>
    navigate({
      to: '/courses/$courseId/$versionId',
      params: { courseId: ref.courseId, versionId: ref.versionId },
    });

  if (lockedBy) {
    return (
      <LessonFrame lessonRef={ref} track="blue" title={item.name} progress={progress} hideTrackSwitch>
        <ContentLockedLesson lessonRef={ref} source={lockedBy} />
      </LessonFrame>
    );
  }

  return (
    <LessonFrame
      lessonRef={ref}
      track="blue"
      title={item.name}
      progress={progress}
      exitWarning={answering ? 'Your practice answers haven’t been submitted yet, so they’ll be lost.' : undefined}
    >
      <QuizRunner
        mode="practice"
        onAnsweringChange={setAnswering}
        lessonRef={ref}
        item={item}
        practiceResult={results.data?.find((r) => r.quizId === ref.itemId)}
        onPracticed={() => void afterPractice()}
        onLocked={setLockedBy}
        onPassed={exit}
        onExit={exit}
      />
    </LessonFrame>
  );
}

/**
 * Green-track feedback form: about the lesson just before it. Opening it starts
 * the item; sending answers (POST /quizzes/{item}/feedback/submit) then stopping
 * the item completes it and moves the student on, as the old frontend did.
 */
function GreenFeedback({
  lessonRef: ref,
  item,
  progress,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
}) {
  const goToNext = useGoToNext(ref, Boolean(item.isAlreadyWatched));
  const complete = useCompleteItem(ref);
  const fields = useMemo(
    () => schemaToFields(item.details.jsonSchema, item.details.uiSchema),
    [item.details.jsonSchema, item.details.uiSchema],
  );
  const alreadyDone = Boolean(item.isAlreadyWatched);
  const watchItem = useRef<Promise<string> | null>(null);
  const queryClient = useQueryClient();
  const mine = useMyFeedback(ref.itemId);
  const answered = mine.data ?? null;
  const [values, setValues] = useState<FormValues>({});
  // Whether the student changed anything since their earlier answer was filled in.
  const [edited, setEdited] = useState(false);
  const prefilled = useRef(false);
  useEffect(() => {
    if (answered && !prefilled.current) {
      prefilled.current = true;
      setValues(answered.details);
    }
  }, [answered]);
  const previousLesson = usePreviousLesson(ref);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSkip = !fields.some((f) => f.required);
  const showLockIfLocked = useShowLockIfLocked(ref);

  useEffect(() => {
    if (!alreadyDone) {
      watchItem.current ??= startItem(ref);
      watchItem.current.catch(showLockIfLocked);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref.itemId, alreadyDone]);

  // Answers already sent: a retry after a failed "complete" must not send them again.
  const sent = useRef(false);

  async function finish(submit: boolean) {
    setRefusal(null);
    if (submit && !sent.current) {
      const problems = validate(fields, values);
      setErrors(problems);
      if (Object.keys(problems).length) {
        document
          .getElementById(
            `fb-${fields.findIndex((f) => problems[fieldName(f)])}`,
          )
          ?.focus();
        return;
      }
    }
    setSending(true);
    setError(null);
    try {
      if (submit && !sent.current) {
        unwrap(
          await api.POST('/api/quizzes/{itemId}/feedback/submit', {
            params: { path: { itemId: ref.itemId } },
            body: {
              details: toSubmission(fields, values),
              courseId: ref.courseId,
              courseVersionId: ref.versionId,
              sectionId: ref.sectionId,
              mode: 'strict',
            } as never,
          }),
        );
        sent.current = true;
        void queryClient.invalidateQueries({ queryKey: myFeedbackKey(ref.itemId) });
      }
      if (!alreadyDone) {
        const id = await (watchItem.current ??= startItem(ref));
        // The backend's progress write can hit a transient Mongo write conflict; one retry clears it.
        await complete.mutateAsync(id).catch(async () => {
          await new Promise((r) => setTimeout(r, 600));
          return complete.mutateAsync(id);
        });
      }
      if (sent.current) toast.success('Thanks for your feedback.');
      await goToNext();
    } catch (e) {
      showLockIfLocked(e);
      const message = (e as Error).message;
      // The form is about the lesson before it: point there when that's the problem.
      if (!sent.current && /previous video/i.test(message ?? '')) {
        setRefusal(message);
        setError(null);
        return;
      }
      setError(
        sent.current
          ? 'Your feedback was sent, but we couldn’t save your progress. Press Continue to try again.'
          : message || 'Couldn’t send your feedback. Please try again.',
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <LessonFrame
      lessonRef={ref}
      track="green"
      title={item.name}
      progress={progress}
      footerLayout="stack"
      footerTone={alreadyDone ? 'success' : 'neutral'}
      footer={
        <>
          <p
            className="text-center text-sm text-muted-foreground empty:hidden sm:text-left"
            aria-live="polite"
          >
            {error ? (
              <span className="text-destructive">{error}</span>
            ) : alreadyDone ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2Icon className="size-4 animate-in zoom-in-50 duration-300" aria-hidden /> Completed
              </span>
            ) : answerable(fields).length > 0 ? (
              `${fields.filter((f) => isAnswered(f, values[fieldName(f)])).length} of ${answerable(fields).length} answered`
            ) : null}
          </p>
          <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
            {answered && !edited && !sent.current ? (
              // Already answered and unchanged: move on without sending it again.
              <Button
                size="lg"
                className="h-11 flex-1 sm:h-10 sm:flex-none"
                onClick={() => void finish(false)}
                disabled={sending}
              >
                {sending && <Spinner />}
                Continue
              </Button>
            ) : (
              <>
                {(canSkip || alreadyDone || answered) && !sent.current && (
                  <Button
                    variant="ghost"
                    size="lg"
                    className="h-11 flex-1 sm:h-10 sm:flex-none"
                    onClick={() => void finish(false)}
                    disabled={sending}
                  >
                    {alreadyDone || answered ? 'Continue' : 'Skip'}
                  </Button>
                )}
                <Button
                  size="lg"
                  className="h-11 flex-1 sm:h-10 sm:flex-none"
                  onClick={() => void finish(true)}
                  disabled={sending || fields.length === 0}
                >
                  {sending && <Spinner />}
                  {sent.current
                    ? 'Continue'
                    : answered
                      ? 'Update feedback'
                      : 'Send feedback'}
                </Button>
              </>
            )}
          </div>
        </>
      }
    >
      <article className="mx-auto w-full max-w-2xl px-4 py-8 sm:py-10">
        <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Feedback
        </p>
        <h1 className="mt-1 font-aleo text-2xl tracking-tight sm:text-3xl">
          {item.name}
        </h1>
        {item.description && item.description !== item.name && (
          <p className="mt-2 text-muted-foreground">{item.description}</p>
        )}
        {answered && (
          <Alert className="mt-6">
            <CheckCircle2Icon />
            <AlertDescription>
              You answered this on {answeredOn(answered.createdAt)}. Change any
              answer and press Update feedback to replace it.
            </AlertDescription>
          </Alert>
        )}
        {refusal && (
          <Alert variant="destructive" className="mt-6">
            <InfoIcon />
            <AlertDescription>
              <p>{refusal} Your answers are kept.</p>
              {previousLesson && (
                <Link
                  to="/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId"
                  params={previousLesson}
                  search={{ track: 'green' }}
                  className="font-medium underline underline-offset-4"
                >
                  Go to the previous lesson
                </Link>
              )}
            </AlertDescription>
          </Alert>
        )}
        <form
          className="mt-8"
          onSubmit={(e) => {
            e.preventDefault();
            void finish(true);
          }}
          noValidate
        >
          {fields.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This feedback form has no questions yet.
            </p>
          ) : (
            <FeedbackFormFields
              cards
              fields={fields}
              values={values}
              errors={errors}
              disabled={sending}
              onChange={(name, v) => {
                setEdited(true);
                setValues((prev) => ({ ...prev, [name]: v }));
                setErrors((prev) => {
                  if (!prev[name]) return prev;
                  const rest = { ...prev };
                  delete rest[name];
                  return rest;
                });
              }}
            />
          )}
        </form>
      </article>
    </LessonFrame>
  );
}

function GreenLesson({
  lessonRef: ref,
  item,
  progress,
  blocked,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
  /** A proctoring violation is in effect — actually pause the video (not just dim it) and stop counting watch time. */
  blocked: boolean;
}) {
  const settings = useCourseSettings(ref.courseId, ref.versionId);
  const complete = useCompleteItem(ref);
  const watchItemId = useRef<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [videoEnded, setVideoEnded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const alreadyDone = Boolean(item.isAlreadyWatched);
  const goToNext = useGoToNext(ref, alreadyDone);
  const showLockIfLocked = useShowLockIfLocked(ref);

  // Open a watch-time record for items not completed yet.
  useEffect(() => {
    if (alreadyDone) return;
    let cancelled = false;
    startItem(ref)
      .then((id) => {
        if (!cancelled) watchItemId.current = id;
      })
      .catch((e: Error) => {
        showLockIfLocked(e);
        if (!cancelled) setStartError(e.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref.itemId, alreadyDone]);

  // Keep it alive: readings while the tab is visible, videos while playing — in
  // either case, never while a proctoring violation is blocking the lesson.
  const active = !blocked && (item.type === 'VIDEO' ? playing : true);
  useEffect(() => {
    if (!active || alreadyDone) return;
    const id = window.setInterval(() => {
      if (watchItemId.current && document.visibilityState === 'visible')
        void heartbeat(watchItemId.current, ref.itemId);
    }, HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [active, alreadyDone, ref.itemId]);

  const ready = alreadyDone || (item.type === 'VIDEO' ? videoEnded : true);

  const goNext = useCallback(async () => {
    setFinishing(true);
    try {
      if (!alreadyDone) {
        if (!watchItemId.current)
          throw new Error(
            startError ??
              'The lesson hasn’t finished starting. Please try again.',
          );
        await complete.mutateAsync(watchItemId.current);
      }
      await goToNext();
    } catch (e) {
      showLockIfLocked(e);
      toast.error(
        (e as Error).message ||
          'Couldn’t save your progress. Please try again.',
      );
    } finally {
      setFinishing(false);
    }
  }, [alreadyDone, complete, goToNext, startError]);

  if (startError && OUT_OF_ORDER.test(startError)) {
    return (
      <LessonFrame
        lessonRef={ref}
        track="green"
        title={item.name}
        progress={progress}
      >
        <LockedLesson lessonRef={ref} track="green" />
      </LessonFrame>
    );
  }

  return (
    <LessonFrame
      lessonRef={ref}
      track="green"
      title={item.name}
      progress={progress}
      footerTone={
        alreadyDone || (ready && item.type === 'VIDEO') ? 'success' : 'neutral'
      }
      footerLayout="stack"
      exitWarning={
        alreadyDone
          ? undefined
          : 'This lesson only counts once you finish it. If you leave now, you’ll start it again next time.'
      }
      footer={
        <>
          <p
            className="text-center text-sm text-muted-foreground empty:hidden sm:text-left"
            aria-live="polite"
          >
            {alreadyDone ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2Icon className="size-4 animate-in zoom-in-50 duration-300" aria-hidden /> Completed
              </span>
            ) : startError ? (
              <span className="text-destructive">{startError}</span>
            ) : item.type === 'VIDEO' && !videoEnded ? (
              'Watch to the end to continue'
            ) : null}
          </p>
          <Button
            size="lg"
            className="h-11 w-full sm:h-10 sm:w-auto"
            onClick={goNext}
            disabled={
              !ready || finishing || Boolean(startError && !alreadyDone)
            }
          >
            {finishing && <Spinner />}
            Continue
          </Button>
        </>
      }
    >
      <LessonContent
        item={item}
        allowSeekForward={
          (settings.data?.settings.seekForwardEnabled ?? false) || alreadyDone
        }
        paused={blocked}
        onPlayingChange={setPlaying}
        onEnded={() => setVideoEnded(true)}
      />
    </LessonFrame>
  );
}

/**
 * Blue track: study mode. Any lesson the backend will serve, free seeking,
 * previous/next through the syllabus. Camera must be on; nothing is detected,
 * reported or saved — no start/stop/heartbeat calls at all.
 */
function BlueLesson({
  lessonRef: ref,
  item,
  progress,
}: {
  lessonRef: LessonRef;
  item: LessonItem;
  progress: number;
}) {
  // Study mode runs no proctoring at all — not even a camera check.
  // It does record study views (not strict progress) for study progress.
  const onPlayingChange = useStudyViewRecorder(ref, item);
  const version = useCourseVersion(ref.versionId);
  // Study mode's Previous/Next skip lessons that aren't available in study mode.
  const syllabus = useFlatSyllabus(version.data);
  const items = syllabusForTrack(version.data, syllabus.items, 'blue').filter((i) => i.availableHere);
  const index = items.findIndex((i) => i._id === ref.itemId);
  const prev = index > 0 ? items[index - 1] : undefined;
  const next = index >= 0 ? items[index + 1] : undefined;

  const linkTo = (target: (typeof items)[number]) => ({
    to: '/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId' as const,
    params: {
      courseId: ref.courseId,
      versionId: ref.versionId,
      moduleId: target.moduleId,
      sectionId: target.sectionId,
      itemId: target._id,
    },
    search: { track: 'blue' as const },
  });

  return (
    <LessonFrame
      lessonRef={ref}
      track="blue"
      title={item.name}
      progress={progress}
      footer={
        <>
          {prev ? (
            <Link
              {...linkTo(prev)}
              className={buttonVariants({ variant: 'ghost' })}
            >
              <ArrowLeftIcon data-icon="inline-start" /> Previous
            </Link>
          ) : (
            <span />
          )}
          <p className="hidden text-xs text-muted-foreground sm:block">
            Study mode · doesn’t count towards your strict progress
          </p>
          {next ? (
            <Link {...linkTo(next)} className={buttonVariants({ size: 'lg' })}>
              Next <ArrowRightIcon data-icon="inline-end" />
            </Link>
          ) : (
            <Link
              to="/courses/$courseId/$versionId"
              params={{ courseId: ref.courseId, versionId: ref.versionId }}
              className={buttonVariants({ size: 'lg' })}
            >
              Back to the course
            </Link>
          )}
        </>
      }
    >
      <LessonContent
        item={item}
        allowSeekForward
        onPlayingChange={onPlayingChange}
        studyFeedback={{
          lessonRef: ref,
          previous: prev
            ? {
                courseId: ref.courseId,
                versionId: ref.versionId,
                moduleId: prev.moduleId,
                sectionId: prev.sectionId,
                itemId: prev._id,
              }
            : null,
        }}
      />
    </LessonFrame>
  );
}

function LessonContent({
  item,
  allowSeekForward,
  paused,
  onPlayingChange,
  onEnded,
  studyFeedback,
}: {
  item: LessonItem;
  allowSeekForward: boolean;
  paused?: boolean;
  onPlayingChange?: (playing: boolean) => void;
  onEnded?: () => void;
  /** Study mode: what a feedback form needs to be answered there. */
  studyFeedback?: { lessonRef: LessonRef; previous: PreviousLessonLink | null };
}) {
  const videoId = item.type === 'VIDEO' ? youtubeId(item.details.URL) : null;
  return (
    <article className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10">
      <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
        {itemTypeMeta(item.type).label}
      </p>
      <h1 className="mt-1 font-aleo text-2xl tracking-tight sm:text-3xl">
        {item.name}
      </h1>
      {item.description && item.description !== item.name && (
        <p className="mt-2 text-muted-foreground">{item.description}</p>
      )}
      <div className="mt-6">
        {item.type === 'VIDEO' &&
          (videoId ? (
            <YouTubePlayer
              videoId={videoId}
              start={toSeconds(item.details.startTime)}
              end={toSeconds(item.details.endTime)}
              allowSeekForward={allowSeekForward}
              paused={paused}
              onPlayingChange={onPlayingChange}
              onEnded={onEnded}
            />
          ) : (
            <Alert>
              <InfoIcon />
              <AlertDescription>
                This video is hosted on ViBe’s own storage, which this version
                of the app can’t play yet.
              </AlertDescription>
            </Alert>
          ))}
        {item.type === 'FEEDBACK' && studyFeedback && (
          <StudyFeedbackForm
            lessonRef={studyFeedback.lessonRef}
            jsonSchema={item.details.jsonSchema}
            uiSchema={item.details.uiSchema}
            previous={studyFeedback.previous}
          />
        )}
        {item.type === 'BLOG' && (
          <div>
            <RichContent content={item.details.content ?? ''} />
            {item.details.estimatedReadTimeInMinutes ? (
              <p className="mt-8 text-xs text-muted-foreground">
                About {item.details.estimatedReadTimeInMinutes} min read
              </p>
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}

/** Blue / green track ticks, using the shadcn Badge with custom colours. */
const TRACK_BADGE: Record<Track, string> = {
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  green: 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300',
};

export function TrackBadge({
  track,
  className,
}: {
  track: Track;
  className?: string;
}) {
  return (
    <Badge className={cn(TRACK_BADGE[track], className)}>
      <BadgeCheckIcon data-icon="inline-start" aria-hidden />
      {TRACKS[track].label}
    </Badge>
  );
}

/**
 * Uxcel lesson frame: close, course progress and track on top; sticky action
 * bar below. On phones the bar stacks its hint above a full-width button and
 * both bars respect the safe areas.
 */
function LessonFrame({
  lessonRef: ref,
  track,
  title,
  progress,
  children,
  footer,
  footerTone = 'neutral',
  footerLayout = 'row',
  exitWarning,
  hideTrackSwitch = false,
}: {
  lessonRef: LessonRef;
  track: Track;
  title?: string;
  progress: number;
  children: ReactNode;
  footer?: ReactNode;
  footerTone?: 'neutral' | 'success';
  footerLayout?: 'row' | 'stack';
  /** When set, closing the lesson asks first (Uxcel's "Hold it right there!"). */
  exitWarning?: string;
  hideTrackSwitch?: boolean;
}) {
  const other: Track = track === 'blue' ? 'green' : 'blue';
  // A strict-only or study-only course has no other mode to switch to.
  const singleMode = !!forcedTrack(courseModeOf(useCourseVersion(ref.versionId).data));
  const navigate = useNavigate();
  const [confirmExit, setConfirmExit] = useState(false);
  const [checkingDevice, setCheckingDevice] = useState(false);
  const course = {
    to: '/courses/$courseId/$versionId' as const,
    params: { courseId: ref.courseId, versionId: ref.versionId },
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header
        className={cn(
          'sticky top-0 z-30 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-md',
          track === 'blue' ? 'border-sky-500/30' : 'border-emerald-500/30',
        )}
      >
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-3 py-2.5 sm:px-4 sm:py-3">
          {exitWarning ? (
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label="Close lesson"
              onClick={() => setConfirmExit(true)}
            >
              <XIcon />
            </Button>
          ) : (
            <Link
              {...course}
              aria-label="Close lesson"
              className={buttonVariants({ variant: 'ghost', size: 'icon-lg' })}
            >
              <XIcon />
            </Link>
          )}
          <ProgressBar
            value={progress}
            className="flex-1 [&_[data-slot=progress-track]]:h-2"
            label="Your progress"
          />
          <span className="hidden max-w-52 truncate text-sm text-muted-foreground md:inline">
            {title}
          </span>
          <TrackBadge track={track} />
          {track === 'green' && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Check my device"
              title="Check my device"
              onClick={() => setCheckingDevice(true)}
            >
              <StethoscopeIcon />
            </Button>
          )}
          {!hideTrackSwitch && !singleMode && (
            <Link
              to="/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId"
              params={ref}
              search={{ track: other }}
              className="hidden text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline sm:inline"
            >
              Switch to {TRACKS[other].label.toLowerCase()}
            </Link>
          )}
        </div>
      </header>
      <DiagnosticsDialog open={checkingDevice} onOpenChange={setCheckingDevice} />
      <main
        id="main"
        className={cn(
          'flex flex-1 flex-col',
          footer
            ? 'pb-[calc(9rem+env(safe-area-inset-bottom))] sm:pb-24'
            : 'pb-[env(safe-area-inset-bottom)]',
        )}
      >
        {children}
      </main>
      {footer && (
        <footer
          className={cn(
            'fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur-md',
            footerTone === 'success'
              ? 'border-emerald-600/20 bg-emerald-50/90 dark:bg-emerald-950/60'
              : 'border-border bg-muted/70',
          )}
        >
          <div
            className={cn(
              'mx-auto flex max-w-5xl gap-4 px-4 py-3',
              footerLayout === 'stack'
                ? 'flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4'
                : 'items-center justify-between',
            )}
          >
            {footer}
          </div>
        </footer>
      )}

      <Sheet open={confirmExit} onOpenChange={setConfirmExit}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="mx-auto max-w-lg gap-0 rounded-t-2xl px-5 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center sm:bottom-6 sm:rounded-2xl sm:border"
        >
          <span
            aria-hidden
            className="mx-auto grid size-14 place-items-center rounded-full bg-primary/15 text-primary"
          >
            <HandIcon className="size-7" />
          </span>
          <SheetTitle className="mt-4 font-aleo text-2xl">
            Hold it right there!
          </SheetTitle>
          <SheetDescription className="mt-2">{exitWarning}</SheetDescription>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Button
              variant="outline"
              size="lg"
              className="h-11"
              onClick={() => void navigate(course)}
            >
              Leave lesson
            </Button>
            <Button
              size="lg"
              className="h-11"
              autoFocus
              onClick={() => setConfirmExit(false)}
            >
              Keep learning
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** A lesson-sized empty state: icon, heading, message and one action. */
function LessonEmpty({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <Empty className="mx-auto w-full max-w-md flex-1 py-16">
      <EmptyHeader>
        {icon && <EmptyMedia variant="icon">{icon}</EmptyMedia>}
        <EmptyTitle>
          <h1 className="font-aleo text-2xl font-normal tracking-tight">
            {title}
          </h1>
        </EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{action}</EmptyContent>
    </Empty>
  );
}

/**
 * A lesson locked after it opened: start or stop was refused. Refetching the
 * lesson gets the same refusal, and the page then shows the locked screen.
 */
function useShowLockIfLocked(ref: LessonRef) {
  const queryClient = useQueryClient();
  return (error: unknown) => {
    if (contentLockRefusal(error))
      void queryClient.invalidateQueries({ queryKey: learnKeys.item(ref) });
  };
}

/** The instructor locked this lesson, or the section or module it's in. */
function ContentLockedLesson({
  lessonRef: ref,
  source,
}: {
  lessonRef: LessonRef;
  source: LockedLevel;
}) {
  return (
    <LessonEmpty
      icon={<LockIcon />}
      title="Locked by your instructor"
      action={
        <Link
          to="/courses/$courseId/$versionId"
          params={{ courseId: ref.courseId, versionId: ref.versionId }}
          className={buttonVariants({ variant: 'outline' })}
        >
          Back to the course
        </Link>
      }
    >
      Your instructor has locked {lockedLevelName(source)}. You can open it again once
      they unlock it. Your progress isn’t affected.
    </LessonEmpty>
  );
}

function LockedLesson({
  lessonRef: ref,
  track,
}: {
  lessonRef: LessonRef;
  track: Track;
}) {
  const path = useCurrentPath(ref.courseId, ref.versionId);
  const next = path.data;
  return (
    <LessonEmpty
      icon={<LockIcon />}
      title={
        track === 'blue'
          ? 'Not unlocked yet'
          : 'Finish the earlier lessons first'
      }
      action={
        next?.item && next.module && next.section ? (
          <Link
            to="/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId"
            params={{
              courseId: ref.courseId,
              versionId: ref.versionId,
              moduleId: next.module.id,
              sectionId: next.section.id,
              itemId: next.item.id,
            }}
            search={{ track: 'green' }}
            className={cn(buttonVariants(), 'h-auto min-h-9 whitespace-normal')}
          >
            Go to your next lesson: {next.item.name}
          </Link>
        ) : (
          <Link
            to="/courses/$courseId/$versionId"
            params={{ courseId: ref.courseId, versionId: ref.versionId }}
            className={buttonVariants({ variant: 'outline' })}
          >
            Back to the course
          </Link>
        )
      }
    >
      {track === 'blue'
        ? 'This lesson isn’t open yet.'
        : 'Strict mode goes one lesson at a time, in order.'}
    </LessonEmpty>
  );
}

/** Links to this same lesson in the other mode. */
function SwitchModeLink({
  lessonRef: ref,
  track,
  variant = 'default',
  children,
}: {
  lessonRef: LessonRef;
  track: Track;
  variant?: 'default' | 'outline';
  children: ReactNode;
}) {
  return (
    <Link
      to="/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId"
      params={ref}
      search={{ track }}
      className={cn(buttonVariants({ variant }), 'h-auto min-h-9 whitespace-normal')}
    >
      {children}
    </Link>
  );
}

/** Study mode refused by the backend: the instructor disabled it for this lesson's module, section or item. */
function StudyModeDisabled({
  lessonRef: ref,
  source,
}: {
  lessonRef: LessonRef;
  source: StudyModeSource;
}) {
  return (
    <LessonEmpty
      icon={<LockIcon />}
      title="Study mode is off here"
      action={
        <SwitchModeLink lessonRef={ref} track="green">
          Switch to strict mode
        </SwitchModeLink>
      }
    >
      The instructor has disabled study mode for {studyModeLevel(source)}. Open it in
      strict mode on a computer.
    </LessonEmpty>
  );
}

/** Quizzes are strict-mode only: proctored, on a computer. */
function StrictOnlyQuiz({ lessonRef: ref }: { lessonRef: LessonRef }) {
  return (
    <LessonEmpty
      icon={<MonitorIcon />}
      title="Quizzes are taken in strict mode"
      action={
        <SwitchModeLink lessonRef={ref} track="green">
          Switch to strict mode
        </SwitchModeLink>
      }
    >
      Take this quiz in strict mode on a computer. Study mode is for watching and
      reading.
    </LessonEmpty>
  );
}

/** A strict-mode link to a lesson the instructor offers in study mode only. */
function StudyOnlyLesson({ lessonRef: ref }: { lessonRef: LessonRef }) {
  return (
    <LessonEmpty
      icon={<BookOpenIcon />}
      title="This lesson is in study mode"
      action={
        <SwitchModeLink lessonRef={ref} track="blue">
          Open in study mode
        </SwitchModeLink>
      }
    >
      Your instructor offers this lesson in study mode only, so it isn’t part of
      your strict progress.
    </LessonEmpty>
  );
}

/** Strict mode on a phone or tablet: it only runs on a computer. */
function ContinueOnComputer({
  lessonRef: ref,
  studyAllowed,
  isQuiz = false,
}: {
  lessonRef: LessonRef;
  studyAllowed: boolean;
  isQuiz?: boolean;
}) {
  return (
    <LessonEmpty
      icon={<MonitorIcon />}
      title="Continue on a computer"
      action={
        studyAllowed ? (
          <SwitchModeLink lessonRef={ref} track="blue">
            {isQuiz ? 'Practise in study mode' : 'Open in study mode'}
          </SwitchModeLink>
        ) : (
          <Link
            to="/courses/$courseId/$versionId"
            params={{ courseId: ref.courseId, versionId: ref.versionId }}
            className={buttonVariants({ variant: 'outline' })}
          >
            Back to the course
          </Link>
        )
      }
    >
      Strict mode, where your progress counts, works only on a computer.
      {studyAllowed
        ? isQuiz
          ? ' You can still practise this quiz here in study mode; practice doesn’t use your attempts or count towards your progress.'
          : ' You can still watch this lesson here in study mode; it won’t count towards your progress.'
        : ''}
    </LessonEmpty>
  );
}

function Notice({
  title,
  icon,
  children,
  lessonRef: ref,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  lessonRef: LessonRef;
}) {
  return (
    <LessonEmpty
      icon={icon}
      title={title}
      action={
        <Link
          to="/courses/$courseId/$versionId"
          params={{ courseId: ref.courseId, versionId: ref.versionId }}
          className={buttonVariants({ variant: 'outline' })}
        >
          Back to the course
        </Link>
      }
    >
      {children}
    </LessonEmpty>
  );
}

/** Route params of the lesson just before this one in the syllabus, if any. */
function usePreviousLesson(ref: LessonRef) {
  const version = useCourseVersion(ref.versionId);
  const { items } = useFlatSyllabus(version.data);
  const index = items.findIndex((i) => i._id === ref.itemId);
  const prev = index > 0 ? items[index - 1] : undefined;
  return prev
    ? {
        courseId: ref.courseId,
        versionId: ref.versionId,
        moduleId: prev.moduleId,
        sectionId: prev.sectionId,
        itemId: prev._id,
      }
    : null;
}
