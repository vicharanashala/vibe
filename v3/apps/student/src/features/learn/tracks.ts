import { useQueries } from '@tanstack/react-query';
import { unwrap } from '@vibe/api';
import { useCallback, useState } from 'react';

import { courseKeys, visibleInOrder, type CourseVersion, type SectionItem } from '@/features/courses/queries';
import { courseModeOf, itemsForTrack, type CourseMode, type TrackItem } from '@/features/study-mode/study-mode';
import { api } from '@/lib/api';

/**
 * Two ways through a course. Students see them as "Study mode" (blue) and
 * "Strict mode" (green); the ids stay blue/green so saved choices and
 * `?track=` links keep working.
 *
 * - **blue**  — study mode. Any device, no proctoring, any order (even in
 *   linear courses), rewatch and seek freely. **No strict progress is saved**;
 *   quizzes are practice that never counts. Lessons are read with
 *   `?mode=study`, so the backend skips the linear lock, never touches
 *   progress, and refuses items where the instructor has disabled study mode.
 * - **green** — strict mode. Computer only, lessons in order when the course
 *   is linear, with every proctoring detector the course has. The only mode
 *   that saves progress.
 *
 * A course offers both unless its course mode is strict only or study only;
 * then that one track is used whatever the saved choice or link says
 * (`forcedTrack`).
 */
export type Track = 'blue' | 'green';

export const TRACKS: Record<Track, { label: string; short: string; description: string }> = {
  blue: {
    label: 'Study mode',
    short: 'Study',
    description: 'Watch, read and practise quizzes freely, on any device. Doesn’t count towards your strict progress or certificate.',
  },
  green: {
    label: 'Strict mode',
    short: 'Strict',
    description: 'On a computer, with proctoring. The only mode that counts towards your progress and certificate.',
  },
};

/** The one track a single-mode course uses, or undefined when it offers both. */
export function forcedTrack(courseMode: CourseMode | undefined): Track | undefined {
  if (courseMode === 'strict') return 'green';
  if (courseMode === 'study') return 'blue';
  return undefined;
}

export function parseTrack(value: unknown): Track | undefined {
  return value === 'blue' || value === 'green' ? value : undefined;
}

const storageKey = (versionId: string) => `vibe:track:${versionId}`;

/** The student's last chosen track for a course (per browser); green by default. */
export function readTrack(versionId: string): Track {
  try {
    return parseTrack(localStorage.getItem(storageKey(versionId))) ?? 'green';
  } catch {
    return 'green';
  }
}

/**
 * The student's track for a course and a setter that remembers it. In a
 * single-mode course (`courseMode` strict or study) the track is that mode's,
 * and the setter changes nothing.
 */
export function useCourseTrack(versionId: string, courseMode?: CourseMode): [Track, (t: Track) => void] {
  const [chosen, setTrackState] = useState<Track>(() => readTrack(versionId));
  const forced = forcedTrack(courseMode);
  const setTrack = useCallback(
    (t: Track) => {
      if (forced) return;
      setTrackState(t);
      try {
        localStorage.setItem(storageKey(versionId), t);
      } catch {
        // storage unavailable — the choice still applies for this visit
      }
    },
    [versionId, forced],
  );
  return [forced ?? chosen, setTrack];
}

export interface FlatItem extends SectionItem {
  moduleId: string;
  sectionId: string;
}

/** Every visible item of a course version in syllabus order (one request per section). */
export function useFlatSyllabus(version: CourseVersion | undefined) {
  const sections = visibleInOrder(version?.modules ?? []).flatMap((m) =>
    visibleInOrder(m.sections).map((s) => ({ moduleId: m.moduleId, sectionId: s.sectionId })),
  );
  const results = useQueries({
    queries: sections.map((s) => ({
      queryKey: courseKeys.sectionItems(version?._id ?? '', s.moduleId, s.sectionId),
      queryFn: async () =>
        unwrap(
          await api.GET('/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items', {
            params: { path: { versionId: version?._id ?? '', moduleId: s.moduleId, sectionId: s.sectionId } },
          }),
        ) as unknown as SectionItem[],
      enabled: Boolean(version),
    })),
  });
  const pending = !version || results.some((r) => r.isPending);
  const items: FlatItem[] = pending
    ? []
    : sections.flatMap((s, i) => visibleInOrder(results[i].data ?? []).map((item) => ({ ...item, ...s })));
  return { items, pending };
}

/**
 * A whole-course item list for `track`: lessons in neither mode dropped, the
 * rest tagged with `availableHere` (their own, section, module and course
 * settings), in syllabus order.
 */
export function syllabusForTrack(version: CourseVersion | undefined, items: FlatItem[], track: Track): TrackItem<FlatItem>[] {
  const courseMode = courseModeOf(version);
  const modules = new Map((version?.modules ?? []).map((m) => [m.moduleId, m]));
  return itemsForTrack(items, track, (item) => {
    const module = modules.get(item.moduleId);
    return { module, section: module?.sections.find((s) => s.sectionId === item.sectionId), courseMode };
  });
}
