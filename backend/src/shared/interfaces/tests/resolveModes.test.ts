import 'reflect-metadata';
import {describe, expect, it} from 'vitest';

import {resolveModes, resolveStudyMode} from '../models.js';

// Spec backend/strict-mode "Course mode" + "Single-mode courses override
// lower settings", backend/study-mode "Study-mode inheritance".
describe('resolveModes', () => {
  it("reads a missing course mode as 'both': both modes on by default", () => {
    expect(resolveModes({}, {}, {})).toEqual({
      studyMode: {allowed: true, source: 'default'},
      strictMode: {enabled: true, source: 'default'},
    });
    expect(resolveModes({}, {}, {}, null)).toEqual(
      resolveModes({}, {}, {}, 'both'),
    );
  });

  it('a strict-only course ignores a study-only item, but keeps its setting', () => {
    const item = {studyModeEnabled: true, strictModeEnabled: false};
    expect(resolveModes(item, {}, {}, 'strict')).toEqual({
      studyMode: {allowed: false, source: 'course'},
      strictMode: {enabled: true, source: 'course'},
    });
    expect(item).toEqual({studyModeEnabled: true, strictModeEnabled: false});
  });

  it('a study-only course ignores a strict-only module', () => {
    const mod = {studyModeEnabled: false, strictModeEnabled: true};
    expect(resolveModes({}, {}, mod, 'study')).toEqual({
      studyMode: {allowed: true, source: 'course'},
      strictMode: {enabled: false, source: 'course'},
    });
  });

  it('switching back to both restores the lower settings', () => {
    const item = {studyModeEnabled: true, strictModeEnabled: false};
    expect(resolveModes(item, {}, {}, 'strict').strictMode.enabled).toBe(true);
    expect(resolveModes(item, {}, {}, 'both')).toEqual({
      studyMode: {allowed: true, source: 'item'},
      strictMode: {enabled: false, source: 'item'},
    });
  });

  it('resolveStudyMode honours the course override', () => {
    expect(
      resolveStudyMode({studyModeEnabled: true}, {}, {}, 'strict'),
    ).toEqual({allowed: false, source: 'course'});
    expect(
      resolveStudyMode({}, {}, {studyModeEnabled: false}, 'study'),
    ).toEqual({allowed: true, source: 'course'});
  });
});
