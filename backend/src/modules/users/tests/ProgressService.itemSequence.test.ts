import {describe, it, expect} from 'vitest';
import {ObjectId} from 'mongodb';
import {ProgressService} from '#users/services/ProgressService.js';
import type {CourseMode} from '#root/shared/interfaces/models.js';

/**
 * Strict sequencing and module-wise progress with a course mode (spec
 * backend/strict-mode "Strict sequencing skips lessons outside strict mode",
 * "Single-mode courses override lower settings"). Fixture: one module, two
 * sections; section 1 holds a, b (study-only), c; section 2 holds d.
 */
function fixture(courseMode?: CourseMode) {
  const id = () => new ObjectId().toString();
  const moduleId = id();
  const s1 = id();
  const s2 = id();
  const g1 = id();
  const g2 = id();
  const [a, b, c, d] = [id(), id(), id(), id()];
  const groups: Record<string, any> = {
    [g1]: {
      _id: g1,
      items: [
        {_id: a, order: 'a', type: 'BLOG'},
        {_id: b, order: 'b', type: 'BLOG', strictModeEnabled: false},
        {_id: c, order: 'c', type: 'BLOG'},
      ],
    },
    [g2]: {_id: g2, items: [{_id: d, order: 'a', type: 'BLOG'}]},
  };
  const version: any = {
    _id: id(),
    courseId: id(),
    ...(courseMode ? {courseMode} : {}),
    modules: [
      {
        moduleId,
        name: 'M',
        order: 'a',
        sections: [
          {sectionId: s1, order: 'a', itemsGroupId: g1},
          {sectionId: s2, order: 'b', itemsGroupId: g2},
        ],
      },
    ],
  };
  const service: any = Object.create(ProgressService.prototype);
  service.itemRepo = {
    readItemsGroup: async (gid: string) => groups[gid],
    findItemsGroupByItemId: async (itemId: string) =>
      Object.values(groups).find(g =>
        g.items.some((i: any) => i._id === itemId),
      ) ?? null,
  };
  service.courseRepo = {
    readVersion: async () => version,
    findVersionByItemGroupId: async () => version,
  };
  return {service, version, moduleId, s1, s2, a, b, c, d};
}

describe('ProgressService strict sequencing with a course mode', () => {
  it('a both-modes course skips the study-only lesson going forward and back', async () => {
    for (const mode of [undefined, 'both'] as const) {
      const f = fixture(mode);
      expect(
        (
          await f.service.getNextItemInSequence(
            f.version,
            f.moduleId,
            f.s1,
            f.a,
          )
        )?.itemId,
      ).toBe(f.c);
      expect(
        (
          await f.service.getPreviousItemInSequence(
            f.version,
            f.moduleId,
            f.s1,
            f.c,
          )
        )?.itemId,
      ).toBe(f.a);
      expect(
        await f.service.isItemStrictModeEnabled(
          f.version,
          f.moduleId,
          f.s1,
          f.b,
        ),
      ).toBe(false);
    }
  });

  it('a strict-only course puts the study-only lesson back in the sequence', async () => {
    const f = fixture('strict');
    expect(
      (await f.service.getNextItemInSequence(f.version, f.moduleId, f.s1, f.a))
        ?.itemId,
    ).toBe(f.b);
    expect(
      (
        await f.service.getPreviousItemInSequence(
          f.version,
          f.moduleId,
          f.s1,
          f.c,
        )
      )?.itemId,
    ).toBe(f.b);
    expect((await f.service.getFirstItemInSequence(f.version))?.itemId).toBe(
      f.a,
    );
    expect(
      await f.service.isItemStrictModeEnabled(f.version, f.moduleId, f.s1, f.b),
    ).toBe(true);
  });

  it('a study-only course has no strict lessons to sequence', async () => {
    const f = fixture('study');
    expect(
      await f.service.getNextItemInSequence(f.version, f.moduleId, f.s1, f.a),
    ).toBeNull();
    expect(await f.service.getFirstItemInSequence(f.version)).toBeNull();
    expect(
      await f.service.isItemStrictModeEnabled(f.version, f.moduleId, f.s1, f.a),
    ).toBe(false);
  });

  it('places the item itself, ignoring a wrong section id from the request', async () => {
    const f = fixture();
    // b sits in s1 and is strict off; naming s2 must not change the answer.
    expect(
      await f.service.isItemStrictModeEnabled(f.version, f.moduleId, f.s2, f.b),
    ).toBe(false);
  });

  it('module-wise progress counts per course mode', async () => {
    for (const [mode, total, completed] of [
      [undefined, 3, 2],
      ['strict', 4, 3],
      ['study', 0, 0],
    ] as const) {
      const f = fixture(mode);
      f.service.progressRepository = {
        getCompletedItems: async () => [f.a, f.b, f.d],
      };
      const [stats] = await f.service.getModuleWiseProgress(
        new ObjectId().toString(),
        f.version.courseId,
        f.version._id,
      );
      expect({
        mode,
        total: stats.totalItems,
        done: stats.completedItems,
      }).toEqual({mode, total, done: completed});
    }
  });
});
