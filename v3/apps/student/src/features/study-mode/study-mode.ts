import { ApiError } from '@vibe/api';

/**
 * Which modes a course version is offered in (backend `courseMode`; missing
 * reads as `'both'`). `'strict'` and `'study'` are hard overrides: module,
 * section and item settings are kept but ignored.
 */
export type CourseMode = 'both' | 'strict' | 'study';

/** Which level an effective study- or strict-mode value came from (backend `resolveModes`). */
export type StudyModeSource = 'item' | 'section' | 'module' | 'course' | 'default';

export interface ResolvedStudyMode {
  allowed: boolean;
  source: StudyModeSource;
}

export interface ResolvedStrictMode {
  enabled: boolean;
  source: StudyModeSource;
}

export interface ResolvedModes {
  study: ResolvedStudyMode;
  strict: ResolvedStrictMode;
}

/** A module, section or item ref as the API returns it; `null`/absent means "inherit". */
export interface StudyModeNode {
  studyModeEnabled?: boolean | null;
}

export interface ModeNode extends StudyModeNode {
  strictModeEnabled?: boolean | null;
}

/** `'both'` unless the version says otherwise (older backends send nothing). */
export function courseModeOf(version: { courseMode?: string | null } | undefined): CourseMode {
  const mode = version?.courseMode;
  return mode === 'strict' || mode === 'study' ? mode : 'both';
}

function resolveChain(
  key: 'studyModeEnabled' | 'strictModeEnabled',
  item: ModeNode | undefined,
  section: ModeNode | undefined,
  module: ModeNode | undefined,
): { on: boolean; source: StudyModeSource } {
  if (item?.[key] != null) return { on: item[key], source: 'item' };
  if (section?.[key] != null) return { on: section[key], source: 'section' };
  if (module?.[key] != null) return { on: module[key], source: 'module' };
  return { on: true, source: 'default' };
}

/**
 * Mirrors the backend's resolveModes: the course mode first (a single-mode
 * course is that mode everywhere, source `'course'`), then item, section and
 * module, both modes on when nothing is set. Used where the app only has the
 * course outline (the lesson response already carries the resolved values).
 */
export function resolveModes(
  item: ModeNode | undefined,
  section: ModeNode | undefined,
  module: ModeNode | undefined,
  courseMode: CourseMode = 'both',
): ResolvedModes {
  if (courseMode === 'strict')
    return { study: { allowed: false, source: 'course' }, strict: { enabled: true, source: 'course' } };
  if (courseMode === 'study')
    return { study: { allowed: true, source: 'course' }, strict: { enabled: false, source: 'course' } };
  const study = resolveChain('studyModeEnabled', item, section, module);
  const strict = resolveChain('strictModeEnabled', item, section, module);
  return { study: { allowed: study.on, source: study.source }, strict: { enabled: strict.on, source: strict.source } };
}

/** The study-mode half of resolveModes. */
export function resolveStudyMode(
  item: StudyModeNode | undefined,
  section: StudyModeNode | undefined,
  module: StudyModeNode | undefined,
  courseMode: CourseMode = 'both',
): ResolvedStudyMode {
  return resolveModes(item, section, module, courseMode).study;
}

/** Whether `modes` lets the lesson open in `track` (blue = study mode, green = strict mode). */
export function availableIn(modes: ResolvedModes, track: 'blue' | 'green'): boolean {
  return track === 'blue' ? modes.study.allowed : modes.strict.enabled;
}

/** Saved in neither mode (legacy data from before the at-least-one-mode rule). Never shown to students. */
export function inNoMode(modes: ResolvedModes): boolean {
  return !modes.study.allowed && !modes.strict.enabled;
}

/** The Studio "Available in" value: the one request body the backend's availability endpoints take. */
export type Availability = 'inherit' | 'both' | 'study' | 'strict';
/** What a node resolves to; `'none'` only for legacy data. */
export type EffectiveAvailability = 'both' | 'study' | 'strict' | 'none';

function effectiveOf(modes: ResolvedModes): EffectiveAvailability {
  if (modes.study.allowed && modes.strict.enabled) return 'both';
  if (modes.study.allowed) return 'study';
  if (modes.strict.enabled) return 'strict';
  return 'none';
}

/**
 * A module's, section's or item's Studio availability. `parents` are nearest
 * first (section then module for an item). `choice` is the stored value:
 * `'inherit'` when neither key is set, else the effective pair (a node with one
 * key set through the old per-mode endpoints shows what it resolves to), and
 * nothing for a legacy node in neither mode.
 * `effective` and `inherited` describe the result, `parent` what "Same as
 * <parent>" means. The course mode is left out: in a single-mode course Studio
 * shows the stored choices, disabled.
 */
export function availabilityOf(
  node: ModeNode,
  parents: ModeNode[],
): { choice: Availability | undefined; effective: EffectiveAvailability; parent: EffectiveAvailability; inherited: boolean } {
  const [nearest, outer] = parents;
  const resolve = (self: ModeNode | undefined) =>
    parents.length === 2
      ? resolveModes(self, nearest, outer)
      : parents.length === 1
        ? resolveModes(undefined, self, nearest)
        : resolveModes(undefined, undefined, self);
  const effective = effectiveOf(resolve(node));
  const parent = effectiveOf(resolve(undefined));
  const inherited = node.studyModeEnabled == null && node.strictModeEnabled == null;
  const choice = inherited ? 'inherit' : effective === 'none' ? undefined : effective;
  return { choice, effective, parent, inherited };
}

/** Where an item sits, to resolve its modes. */
export interface TrackContext {
  section?: ModeNode;
  module?: ModeNode;
  courseMode?: CourseMode;
}

export type TrackItem<T> = T & { modes: ResolvedModes; availableHere: boolean };

/**
 * The items a track lists: every lesson available in at least one mode, each
 * tagged with whether it opens in this track (`availableHere`), so the outline
 * can mark the others "Study mode only" / "Strict mode only" and navigation can
 * skip them. Items in neither mode are dropped. `ctx` is the items' section and
 * module, or a function giving them per item (for a whole-course list).
 */
export function itemsForTrack<T extends ModeNode>(
  items: T[],
  track: 'blue' | 'green',
  ctx: TrackContext | ((item: T) => TrackContext),
): TrackItem<T>[] {
  return items.flatMap((item) => {
    const where = typeof ctx === 'function' ? ctx(item) : ctx;
    const modes = resolveModes(item, where.section, where.module, where.courseMode);
    return inNoMode(modes) ? [] : [{ ...item, modes, availableHere: availableIn(modes, track) }];
  });
}

export type StudyModeRefusal =
  | { kind: 'disabled'; source: Exclude<StudyModeSource, 'default'> }
  | { kind: 'quiz' };

/**
 * The backend refuses a study-mode read with a 403 whose body `name` says why
 * (STUDY_MODE_DISABLED with `details.source`; STUDY_MODE_QUIZ from backends
 * older than practice quizzes). Anything else — including a
 * linear-progression 403 — is not a study-mode refusal.
 */
export function studyModeRefusal(error: unknown): StudyModeRefusal | undefined {
  if (!(error instanceof ApiError) || error.status !== 403) return undefined;
  const body = error.body as { name?: string; details?: { source?: string } } | null;
  if (body?.name === 'STUDY_MODE_QUIZ') return { kind: 'quiz' };
  if (body?.name === 'STUDY_MODE_DISABLED') {
    const source = body.details?.source;
    return {
      kind: 'disabled',
      source: source === 'item' || source === 'section' || source === 'module' || source === 'course' ? source : 'item',
    };
  }
  return undefined;
}

/** "this course" / "this module" / "this section" / "this lesson" — the level named in instructor-disabled notices. */
export function studyModeLevel(source: StudyModeSource): string {
  if (source === 'course') return 'this course';
  if (source === 'module') return 'this module';
  if (source === 'section') return 'this section';
  return 'this lesson';
}
