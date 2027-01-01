import type {ICourseRepository} from '#root/shared/database/interfaces/ICourseRepository.js';
import type {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import type {
  ICourseVersion,
  IModule,
  ISection,
} from '#root/shared/interfaces/models.js';
import type {ClientSession} from 'mongodb';

type VersionLike = Pick<ICourseVersion, 'modules'> &
  Partial<Pick<ICourseVersion, '_id' | 'courseId' | 'courseMode'>>;

/** The module and section of `version` whose section holds `itemsGroupId`. */
export function findSectionByItemsGroup<V extends VersionLike>(
  version: V | null | undefined,
  itemsGroupId: string,
): {module: IModule; section: ISection} | null {
  for (const module of version?.modules ?? []) {
    for (const section of module.sections ?? []) {
      if (section.itemsGroupId?.toString() === itemsGroupId) {
        return {module, section};
      }
    }
  }
  return null;
}

export interface ItemPlacement<V> {
  /** The item's ref on its ItemsGroup (own mode settings, isHidden...). */
  ref: any;
  itemsGroupId: string;
  version: V;
  module: IModule;
  section: ISection;
}

/**
 * Where an item really sits: its ItemsGroup, then the version, module and
 * section that hold that group (spec backend/strict-mode "Mode is resolved
 * from where the lesson sits"). Module and section ids sent in a request are
 * never used, so they can't change a mode or lock check. `known` is a version
 * the caller already read; it is used when it holds the item, saving a read.
 * Null when the item can't be placed in any version.
 */
export async function locateItem<V extends VersionLike = ICourseVersion>(
  repos: {itemRepo: IItemRepository; courseRepo: ICourseRepository},
  itemId: string,
  known?: V | null,
  session?: ClientSession,
): Promise<ItemPlacement<V> | null> {
  const group = await repos.itemRepo.findItemsGroupByItemId(itemId, session);
  if (!group?._id) return null;
  const ref = group.items?.find(i => i._id?.toString() === itemId);
  if (!ref) return null;
  const itemsGroupId = group._id.toString();

  let version: V | null | undefined = known;
  let place = findSectionByItemsGroup(version, itemsGroupId);
  if (!place) {
    version = (await repos.courseRepo.findVersionByItemGroupId(
      itemsGroupId,
      session,
    )) as unknown as V | null;
    place = findSectionByItemsGroup(version, itemsGroupId);
  }
  if (!place || !version) return null;
  return {ref, itemsGroupId, version, ...place};
}
