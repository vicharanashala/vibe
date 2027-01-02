import 'reflect-metadata';
import {describe, expect, it} from 'vitest';
import {
  availabilitySettings,
  nodesWithoutMode,
} from '../utils/modeAvailability.js';
import {
  NoModeAvailableError,
  NO_MODE_NODES_LISTED,
} from '../errors/NoModeAvailableError.js';

// Spec backend/study-mode "Every node keeps at least one mode".
function fixture(
  opts: {
    courseMode?: 'both' | 'strict' | 'study';
    module?: object;
    section?: object;
    video?: object;
  } = {},
) {
  return {
    version: {
      courseMode: opts.courseMode,
      modules: [
        {
          moduleId: 'm1',
          name: 'Module',
          ...opts.module,
          sections: [
            {
              sectionId: 's1',
              name: 'Section',
              itemsGroupId: 'g1',
              ...opts.section,
            },
          ],
        },
      ],
    },
    groups: [
      {
        _id: 'g1',
        items: [
          {_id: 'v1', name: 'Video', ...opts.video},
          {_id: 'v2', name: 'Other'},
        ],
      },
    ],
  };
}

describe('nodesWithoutMode', () => {
  it('finds nothing in an untouched course', () => {
    const f = fixture();
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([]);
  });

  it('names an item whose own settings are both off', () => {
    const f = fixture({
      video: {studyModeEnabled: false, strictModeEnabled: false},
    });
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([
      {level: 'item', id: 'v1', name: 'Video'},
    ]);
  });

  it('names an item left without a mode by an inherited setting', () => {
    // The video disallows study; its module leaves strict mode.
    const f = fixture({
      video: {studyModeEnabled: false},
      module: {strictModeEnabled: false},
    });
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([
      {level: 'item', id: 'v1', name: 'Video'},
    ]);
  });

  it('accepts an item override that fixes it', () => {
    // Video set to strict only, then the module to study only.
    const f = fixture({
      video: availabilitySettings('strict'),
      module: availabilitySettings('study'),
    });
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([]);
  });

  it('names a module and section whose own chain is both off, hidden ones included', () => {
    const f = fixture({
      module: {
        studyModeEnabled: false,
        strictModeEnabled: false,
        isHidden: true,
      },
      section: {studyModeEnabled: true},
    });
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([
      {level: 'module', id: 'm1', name: 'Module'},
    ]);
  });

  it('skips deleted modules and sections', () => {
    const f = fixture({
      module: {studyModeEnabled: false, strictModeEnabled: false},
    });
    (f.version.modules[0] as any).isDeleted = true;
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([]);
  });

  it('finds nothing in a single-mode course, and the nodes again when it is back to both', () => {
    const both = {studyModeEnabled: false, strictModeEnabled: false};
    for (const courseMode of ['strict', 'study'] as const) {
      const f = fixture({courseMode, video: both});
      expect(nodesWithoutMode(f.version, f.groups)).toEqual([]);
    }
    const f = fixture({courseMode: 'both', video: both});
    expect(nodesWithoutMode(f.version, f.groups)).toEqual([
      {level: 'item', id: 'v1', name: 'Video'},
    ]);
  });
});

describe('NoModeAvailableError', () => {
  it('is a 409 named NO_MODE_AVAILABLE listing the first 20 nodes', () => {
    const nodes = Array.from({length: 25}, (_, i) => ({
      level: 'item' as const,
      id: `v${i}`,
      name: `Video ${i}`,
    }));
    const err = new NoModeAvailableError(nodes);
    expect(err.httpCode).toBe(409);
    expect(err.name).toBe('NO_MODE_AVAILABLE');
    expect(err.details.nodes).toHaveLength(NO_MODE_NODES_LISTED);
    expect(err.details.nodes[0]).toEqual({
      level: 'item',
      id: 'v0',
      name: 'Video 0',
    });
  });
});

describe('availabilitySettings', () => {
  it('maps each choice onto the two stored settings', () => {
    expect(availabilitySettings('inherit')).toEqual({
      studyModeEnabled: null,
      strictModeEnabled: null,
    });
    expect(availabilitySettings('both')).toEqual({
      studyModeEnabled: true,
      strictModeEnabled: true,
    });
    expect(availabilitySettings('study')).toEqual({
      studyModeEnabled: true,
      strictModeEnabled: false,
    });
    expect(availabilitySettings('strict')).toEqual({
      studyModeEnabled: false,
      strictModeEnabled: true,
    });
  });
});
