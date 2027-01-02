import { visibleInOrder, type CourseVersion, type SectionItem } from '@/features/courses/queries';
import { resolveContentLock } from '@/features/content-lock/content-lock';
import { availableIn, courseModeOf, resolveModes } from '@/features/study-mode/study-mode';

import { isOrderLocked } from './linear-progression';
import type { LessonRef } from './queries';

export interface NextLesson {
  moduleId: string;
  sectionId: string;
  itemId: string;
}

/**
 * The lesson after `ref` in course order that the student can open in strict
 * mode, or null when there is none. Skips what the backend would refuse or never
 * serves in strict mode: hidden, not available in strict mode (study mode only,
 * by its own setting or the course mode), locked by the instructor, or not
 * reached yet in a linear course.
 */
export async function findNextLesson({
  ref,
  version,
  linear,
  currentItemId,
  loadItems,
}: {
  ref: LessonRef;
  version: CourseVersion;
  linear: boolean;
  /** The lesson the student's saved progress points at. */
  currentItemId: string | undefined;
  loadItems: (moduleId: string, sectionId: string) => Promise<SectionItem[]>;
}): Promise<NextLesson | null> {
  const courseMode = courseModeOf(version);
  const sections = visibleInOrder(version.modules).flatMap((module) =>
    visibleInOrder(module.sections).map((section) => ({ module, section })),
  );
  const start = sections.findIndex(
    ({ module, section }) => module.moduleId === ref.moduleId && section.sectionId === ref.sectionId,
  );
  if (start === -1) return null;

  // One section at a time: the next lesson is nearly always in this one.
  for (const { module, section } of sections.slice(start)) {
    const { moduleId } = module;
    const { sectionId } = section;
    let items = visibleInOrder(await loadItems(moduleId, sectionId));
    if (sectionId === ref.sectionId) {
      const index = items.findIndex((item) => item._id === ref.itemId);
      if (index === -1) return null;
      items = items.slice(index + 1);
    }
    const next = items.find(
      (item) =>
        availableIn(resolveModes(item, section, module, courseMode), 'green') &&
        !resolveContentLock(item, section, module).locked &&
        !isOrderLocked({ linear, alreadyDone: Boolean(item.isCompleted), itemId: item._id, currentItemId }),
    );
    if (next) return { moduleId, sectionId, itemId: next._id };
  }
  return null;
}
