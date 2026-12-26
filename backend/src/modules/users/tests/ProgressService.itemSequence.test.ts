import {describe, it, expect, vi} from 'vitest';
import {ProgressService} from '#users/services/ProgressService.js';

const ITEMS: Record<string, object[]> = {
  g1: [
    {_id: 'B', order: 'b'},
    {_id: 'A', order: 'a'},
    {_id: 'H', order: 'c', isHidden: true},
    {_id: 'O', order: 'd', strictModeEnabled: false},
    {_id: 'C', order: 'e'},
  ],
  g2: [],
  g3: [{_id: 'X', order: 'a', isHidden: true}],
  g4: [{_id: 'D', order: 'a'}],
};

// m2 is stored first but comes second, and m3 has no sections yet.
const COURSE: any = {
  modules: [
    {
      moduleId: 'm2',
      order: 'b',
      sections: [
        {sectionId: 's3', order: 'a', itemsGroupId: 'g3'},
        {sectionId: 's4', order: 'b', itemsGroupId: 'g4'},
      ],
    },
    {
      moduleId: 'm1',
      order: 'a',
      sections: [
        {sectionId: 's1', order: 'a', itemsGroupId: 'g1'},
        {sectionId: 's2', order: 'b', itemsGroupId: 'g2'},
      ],
    },
    {moduleId: 'm3', order: 'c', sections: []},
  ],
};

function makeService() {
  const service: any = Object.create(ProgressService.prototype);
  service.itemRepo = {
    readItemsGroup: vi.fn(async (id: string) => ({items: ITEMS[id]})),
  };
  return service;
}

describe('ProgressService item sequence', () => {
  it.each([
    ['the next item in the section', 'm1', 's1', 'A', 'B'],
    ['past hidden and non-strict items', 'm1', 's1', 'B', 'C'],
    ['on from a non-strict item', 'm1', 's1', 'O', 'C'],
    ['to the next section from a hidden item', 'm1', 's1', 'H', 'D'],
    ['past sections with nothing to show', 'm1', 's1', 'C', 'D'],
    ['nowhere after the last item', 'm2', 's4', 'D', undefined],
    ['nowhere from an unknown section', 'm1', 's9', 'A', undefined],
  ])('next goes %s', async (_name, moduleId, sectionId, itemId, expected) => {
    const next = await makeService().getNextItemInSequence(
      COURSE,
      moduleId,
      sectionId,
      itemId,
    );
    expect(next?.itemId).toBe(expected);
  });

  it.each([
    ['over hidden and non-strict items', 'm1', 's1', 'C', 'B'],
    ['to the last item of an earlier module', 'm2', 's4', 'D', 'C'],
    ['nowhere before the first item', 'm1', 's1', 'A', undefined],
  ])(
    'previous goes back %s',
    async (_name, moduleId, sectionId, itemId, expected) => {
      const previous = await makeService().getPreviousItemInSequence(
        COURSE,
        moduleId,
        sectionId,
        itemId,
      );
      expect(previous?.itemId).toBe(expected);
    },
  );

  it('finds the first incomplete item, reading each section once', async () => {
    const service = makeService();
    const item = await service.findFirstIncompleteItemInSequence(
      COURSE,
      new Set(['A', 'B', 'C']),
    );
    expect(item).toEqual({
      moduleId: 'm2',
      sectionId: 's4',
      itemId: 'D',
      completed: false,
    });
    expect(service.itemRepo.readItemsGroup).toHaveBeenCalledTimes(4);
  });
});
