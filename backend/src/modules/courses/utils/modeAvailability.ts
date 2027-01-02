import type {ClientSession} from 'mongodb';
import type {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import {CourseMode, resolveModes} from '#root/shared/interfaces/models.js';
import {NoModeAvailableError} from '../errors/NoModeAvailableError.js';

/** The four choices of the "Available in" control (design D2). */
export type Availability = 'inherit' | 'both' | 'study' | 'strict';
export const AVAILABILITIES: readonly Availability[] = [
  'inherit',
  'both',
  'study',
  'strict',
];

/**
 * The two stored settings for an availability value; `null` means the key is
 * deleted (inherit). No new storage: `both` is on/on, `study` is study on and
 * strict off, `strict` the reverse.
 */
export function availabilitySettings(mode: Availability): {
  studyModeEnabled: boolean | null;
  strictModeEnabled: boolean | null;
} {
  switch (mode) {
    case 'inherit':
      return {studyModeEnabled: null, strictModeEnabled: null};
    case 'both':
      return {studyModeEnabled: true, strictModeEnabled: true};
    case 'study':
      return {studyModeEnabled: true, strictModeEnabled: false};
    case 'strict':
      return {studyModeEnabled: false, strictModeEnabled: true};
  }
}

/** Writes (or, for null, deletes) a node's mode setting in place. */
export function applySetting(
  node: Record<string, unknown>,
  key: 'studyModeEnabled' | 'strictModeEnabled',
  value: boolean | null,
): void {
  if (value === null) delete node[key];
  else node[key] = value;
}

export interface NoModeNode {
  level: 'module' | 'section' | 'item';
  id: string;
  name: string;
}

type ModeNode = {
  studyModeEnabled?: boolean | null;
  strictModeEnabled?: boolean | null;
  isDeleted?: boolean;
  name?: string;
};
type VersionLike = {
  _id?: unknown;
  courseMode?: CourseMode | null;
  modules?: (ModeNode & {
    moduleId?: unknown;
    sections?: (ModeNode & {sectionId?: unknown; itemsGroupId?: unknown})[];
  })[];
};
type GroupLike = {_id?: unknown; items?: (ModeNode & {_id?: unknown})[]};

/** Whether a node, through its own chain, resolves to neither mode. */
export function resolvesToNoMode(
  item: ModeNode | undefined,
  section: ModeNode | undefined,
  courseModule: ModeNode | undefined,
  courseMode?: CourseMode | null,
): boolean {
  const {studyMode, strictMode} = resolveModes(
    item,
    section,
    courseModule,
    courseMode,
  );
  return !studyMode.allowed && !strictMode.enabled;
}

/**
 * Every non-deleted module, section and item (hidden ones too) that resolves
 * to neither study mode nor strict mode, each through its own chain: a module
 * by itself, a section by section > module, an item by item > section >
 * module. Empty for a `strict` or `study` course, which gives every node a
 * mode by construction.
 */
export function nodesWithoutMode(
  version: VersionLike | null | undefined,
  groups: GroupLike[],
): NoModeNode[] {
  const courseMode = version?.courseMode;
  if (courseMode === 'strict' || courseMode === 'study') return [];
  const byId = new Map(groups.map(g => [String(g._id), g]));
  const out: NoModeNode[] = [];
  for (const m of version?.modules ?? []) {
    if (m.isDeleted) continue;
    if (resolvesToNoMode(undefined, undefined, m, courseMode)) {
      out.push({level: 'module', id: String(m.moduleId), name: m.name ?? ''});
    }
    for (const s of m.sections ?? []) {
      if (s.isDeleted) continue;
      if (resolvesToNoMode(undefined, s, m, courseMode)) {
        out.push({
          level: 'section',
          id: String(s.sectionId),
          name: s.name ?? '',
        });
      }
      if (!s.itemsGroupId) continue;
      for (const ref of byId.get(String(s.itemsGroupId))?.items ?? []) {
        if (ref.isDeleted) continue;
        if (resolvesToNoMode(ref, s, m, courseMode)) {
          out.push({level: 'item', id: String(ref._id), name: ref.name ?? ''});
        }
      }
    }
  }
  return out;
}

/** The ItemsGroup ids of a version's non-deleted sections. */
export function itemsGroupIdsOf(version: VersionLike | null | undefined) {
  return (version?.modules ?? [])
    .filter(m => !m.isDeleted)
    .flatMap(m => m.sections ?? [])
    .filter(s => !s.isDeleted && s.itemsGroupId)
    .map(s => String(s.itemsGroupId));
}

/**
 * The at-least-one-mode safety net every mode setter runs on the would-be
 * structure inside its transaction, before writing (design D2). `version` is
 * the version as it will be saved; `changedGroup` an ItemsGroup already
 * changed in memory, used instead of the stored copy. Throws
 * NoModeAvailableError listing the nodes that would be left without a mode.
 */
export async function assertEveryNodeHasAMode(
  itemRepo: IItemRepository,
  version: VersionLike,
  session?: ClientSession,
  changedGroup?: GroupLike,
): Promise<void> {
  const courseMode = version.courseMode;
  if (courseMode === 'strict' || courseMode === 'study') return;
  const ids = itemsGroupIdsOf(version);
  const stored = ids.length
    ? ((await itemRepo.readItemsGroupsByIds(ids, session)) as GroupLike[])
    : [];
  const groups = changedGroup
    ? [
        changedGroup,
        ...stored.filter(g => String(g._id) !== String(changedGroup._id)),
      ]
    : stored;
  const nodes = nodesWithoutMode(version, groups);
  if (nodes.length === 0) return;
  // ItemsGroup refs don't always carry the item's name; look up the ones
  // listed (at most 20) so the refusal can name them.
  const listed = new NoModeAvailableError(nodes).details.nodes;
  await Promise.all(
    listed
      .filter(n => n.level === 'item' && !n.name)
      .map(async n => {
        try {
          const item = await itemRepo.readItem(String(version._id), n.id);
          n.name = (item as {name?: string} | null)?.name ?? '';
        } catch {
          // Naming is best effort; the id is enough to find it.
        }
      }),
  );
  throw new NoModeAvailableError(nodes);
}
