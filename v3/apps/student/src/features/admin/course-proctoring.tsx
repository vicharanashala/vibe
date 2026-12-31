import {
  CameraIcon,
  EarIcon,
  FastForwardIcon,
  FocusIcon,
  GraduationCapIcon,
  HandIcon,
  ImageOffIcon,
  ListOrderedIcon,
  MousePointerClickIcon,
  ScanFaceIcon,
  UsersRoundIcon,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { useCourseVersion } from '@/features/courses/queries';
import { useCourseSettings } from '@/features/learn/queries';
import { courseModeOf, type CourseMode } from '@/features/study-mode/study-mode';
import { cn } from '@/lib/utils';

import { describeNoModeNodes, noModeNodes, useSetCourseMode, useUpdateCourseSettings } from './queries';
import { ErrorText } from './studio-ui';

/** The course mode choices; a missing value is "both". */
export const COURSE_MODES: { value: CourseMode; label: string }[] = [
  { value: 'both', label: 'Both modes (default)' },
  { value: 'strict', label: 'Strict mode only' },
  { value: 'study', label: 'Study mode only' },
];

/** Mirrors the backend's ProctoringComponent enum order exactly (ISettingRepository.ts). */
export const DETECTORS: { key: string; label: string; description: string; icon: LucideIcon; implemented: boolean }[] = [
  { key: 'cameraMic', label: 'Camera and microphone', description: 'Students must keep both on for the whole lesson.', icon: CameraIcon, implemented: true },
  { key: 'blurDetection', label: 'Blur detection', description: 'Flags a blurry or covered camera.', icon: FocusIcon, implemented: true },
  { key: 'faceCountDetection', label: 'Face count', description: 'Flags when no face, or more than one, is in view.', icon: UsersRoundIcon, implemented: true },
  { key: 'handGestureDetection', label: 'Hand gestures', description: 'Flags hand signals held up to the camera.', icon: HandIcon, implemented: true },
  { key: 'voiceDetection', label: 'Voice detection', description: 'Flags talking during the lesson.', icon: EarIcon, implemented: true },
  { key: 'virtualBackgroundDetection', label: 'Virtual background', description: 'Not available yet.', icon: ImageOffIcon, implemented: false },
  { key: 'rightClickDisabled', label: 'Disable right-click', description: 'Blocks the right-click menu inside lessons.', icon: MousePointerClickIcon, implemented: true },
  { key: 'faceRecognition', label: 'Face recognition', description: 'Checks the person on camera is the registered student.', icon: ScanFaceIcon, implemented: true },
];

/** Per-course detector and progression switches, laid out like Luma's registration settings. */
export function CourseProctoring({ courseId, versionId }: { courseId: string; versionId: string }) {
  const settings = useCourseSettings(courseId, versionId);
  const update = useUpdateCourseSettings(courseId, versionId);
  // The course mode lives on the course version and is saved through its own
  // endpoint, never the settings PUT (which replaces the whole settings object).
  const version = useCourseVersion(versionId);
  const setCourseMode = useSetCourseMode(versionId);
  const [modeChoice, setModeChoice] = useState<CourseMode | null>(null);
  const savedMode = courseModeOf(version.data);
  const currentMode = modeChoice ?? savedMode;
  const modeDirty = currentMode !== savedMode;
  const [toggles, setToggles] = useState<Record<string, boolean> | null>(null);
  const [linearToggle, setLinearToggle] = useState<boolean | null>(null);
  const [seekForwardToggle, setSeekForwardToggle] = useState<boolean | null>(null);

  const saved = Object.fromEntries(
    DETECTORS.map((d) => [d.key, settings.data?.settings.proctors?.detectors?.find((c) => c.detectorName === d.key)?.settings.enabled ?? false]),
  );
  const current = toggles ?? saved;

  const savedLinear = settings.data?.settings.linearProgressionEnabled !== false;
  const currentLinear = linearToggle ?? savedLinear;

  const savedSeekForward = settings.data?.settings.seekForwardEnabled ?? false;
  const currentSeekForward = seekForwardToggle ?? savedSeekForward;

  const settingsDirty =
    DETECTORS.some((d) => current[d.key] !== saved[d.key]) ||
    currentLinear !== savedLinear ||
    currentSeekForward !== savedSeekForward;
  const dirty = settingsDirty || modeDirty;
  const saving = update.isPending || setCourseMode.isPending;
  const enabledCount = DETECTORS.filter((d) => current[d.key]).length;

  function save() {
    if (!settings.data) return;
    if (modeDirty) {
      // Back to the saved value either way: the version refetches on success,
      // and a refused change keeps what was saved.
      setCourseMode
        .mutateAsync(currentMode)
        .then(() => {
          if (!settingsDirty) toast.success('Course mode saved.');
        })
        .catch((e: Error) => {
          const nodes = noModeNodes(e);
          toast.error(
            nodes
              ? `The course mode wasn’t saved: ${describeNoModeNodes(nodes)} would be left in neither study nor strict mode.`
              : `The course mode wasn’t saved: ${e.message}`,
          );
        })
        .finally(() => setModeChoice(null));
    }
    if (!settingsDirty) return;
    const { proctors: _proctors, ...rest } = settings.data.settings;
    update.mutate(
      {
        ...rest,
        linearProgressionEnabled: currentLinear,
        seekForwardEnabled: currentSeekForward,
        detectors: DETECTORS.map((d) => ({ detectorName: d.key, settings: { enabled: current[d.key] ?? false } })),
      },
      {
        onSuccess: () => {
          setToggles(null);
          setLinearToggle(null);
          setSeekForwardToggle(null);
          toast.success('Course settings saved.');
        },
      },
    );
  }

  function discard() {
    setModeChoice(null);
    setToggles(null);
    setLinearToggle(null);
    setSeekForwardToggle(null);
  }

  if (settings.isPending || version.isPending) return <Skeleton className="h-96 rounded-2xl" />;
  if (settings.isError) return <ErrorText error={settings.error} />;

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <h3 className="text-base font-semibold">Course progression</h3>
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          <li>
            <label
              htmlFor="linear-progression-toggle"
              className="flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-muted/30"
            >
              <span
                className={cn(
                  'grid size-10 shrink-0 place-items-center rounded-xl',
                  currentLinear ? 'bg-blush text-blush-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                <ListOrderedIcon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">Linear course progression</span>
                <span className="block text-sm text-muted-foreground">
                  Students must follow lessons and modules sequentially. When off, students can access lessons out of order, and modules can be reordered in Content.
                </span>
              </span>
              <Switch
                id="linear-progression-toggle"
                checked={currentLinear}
                onCheckedChange={(c) => setLinearToggle(c === true)}
              />
            </label>
          </li>
          <li>
            <label
              htmlFor="seek-forward-toggle"
              className="flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-muted/30"
            >
              <span
                className={cn(
                  'grid size-10 shrink-0 place-items-center rounded-xl',
                  currentSeekForward ? 'bg-blush text-blush-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                <FastForwardIcon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">Fast-forward in videos</span>
                <span className="block text-sm text-muted-foreground">
                  Allow students to seek and scrub forward through video lessons without watching in real time.
                </span>
              </span>
              <Switch
                id="seek-forward-toggle"
                checked={currentSeekForward}
                onCheckedChange={(c) => setSeekForwardToggle(c === true)}
              />
            </label>
          </li>
          <li className="flex items-start gap-4 px-5 py-4">
            <span
              className={cn(
                'grid size-10 shrink-0 place-items-center rounded-xl',
                currentMode === 'both' ? 'bg-muted text-muted-foreground' : 'bg-blush text-blush-foreground',
              )}
            >
              <GraduationCapIcon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span id="course-mode-label" className="block text-sm font-medium">
                Course mode
              </span>
              <span className="block text-sm text-muted-foreground">
                Which modes students can use. Strict mode only or study mode only applies to the whole course; module, section and lesson settings are kept and apply again when you go back to both.
              </span>
              <RadioGroup
                aria-labelledby="course-mode-label"
                value={currentMode}
                onValueChange={(v) => setModeChoice(v as CourseMode)}
                className="mt-3 gap-2"
              >
                {COURSE_MODES.map((m) => (
                  <Field key={m.value} orientation="horizontal">
                    <RadioGroupItem value={m.value} id={`course-mode-${m.value}`} />
                    <FieldLabel htmlFor={`course-mode-${m.value}`} className="font-normal">
                      {m.label}
                    </FieldLabel>
                  </Field>
                ))}
              </RadioGroup>
            </span>
          </li>
        </ul>
      </div>

      <div className="grid gap-3">
        <h3 className="text-base font-semibold">Proctoring checks</h3>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-secondary/60 px-5 py-4">
          <div>
            <p className="font-medium">{enabledCount === 0 ? 'Proctoring is off' : `${enabledCount} of ${DETECTORS.filter((d) => d.implemented).length} checks on`}</p>
            <p className="text-sm text-muted-foreground">Checks run only in strict mode, where progress counts towards the certificate. Study mode is never proctored.</p>
          </div>
        </div>

        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {DETECTORS.map((d) => (
            <li key={d.key}>
              <label
                htmlFor={`detector-${d.key}`}
                className={cn('flex items-center gap-4 px-5 py-4', d.implemented ? 'cursor-pointer hover:bg-muted/30' : 'opacity-60')}
              >
                <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', current[d.key] ? 'bg-blush text-blush-foreground' : 'bg-muted text-muted-foreground')}>
                  <d.icon className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{d.label}</span>
                  <span className="block text-sm text-muted-foreground">{d.description}</span>
                </span>
                <Switch
                  id={`detector-${d.key}`}
                  checked={current[d.key] ?? false}
                  disabled={!d.implemented}
                  onCheckedChange={(c) => setToggles({ ...current, [d.key]: c === true })}
                />
              </label>
            </li>
          ))}
        </ul>
      </div>

      {(dirty || update.isError) && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card/95 px-5 py-3 shadow-lg backdrop-blur">
          {update.isError ? <ErrorText error={update.error} /> : <p className="text-sm text-muted-foreground">You have unsaved changes.</p>}
          <div className="flex gap-2">
            <Button variant="outline" onClick={discard} disabled={saving}>
              Discard
            </Button>
            <Button onClick={save} disabled={saving || !dirty}>
              {saving && <Spinner className="size-4" />}
              Save changes
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
