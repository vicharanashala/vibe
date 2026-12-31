import 'reflect-metadata';
import {describe, expect, it} from 'vitest';

import {resolveStrictMode} from '../models.js';

describe('resolveStrictMode', () => {
  it('includes items in strict mode by default when nothing is set', () => {
    expect(resolveStrictMode({}, {}, {})).toEqual({
      enabled: true,
      source: 'default',
    });
    expect(resolveStrictMode(undefined, undefined, undefined)).toEqual({
      enabled: true,
      source: 'default',
    });
  });

  it('treats null (an unset field read back from MongoDB) as inherit', () => {
    expect(
      resolveStrictMode(
        {strictModeEnabled: null},
        {strictModeEnabled: null},
        {strictModeEnabled: null},
      ),
    ).toEqual({enabled: true, source: 'default'});
    expect(
      resolveStrictMode(
        {strictModeEnabled: null},
        {strictModeEnabled: null},
        {strictModeEnabled: false},
      ),
    ).toEqual({enabled: false, source: 'module'});
  });

  it('inherits a module that removes strict mode', () => {
    expect(resolveStrictMode({}, {}, {strictModeEnabled: false})).toEqual({
      enabled: false,
      source: 'module',
    });
  });

  it('lets an item override its module', () => {
    expect(
      resolveStrictMode(
        {strictModeEnabled: true},
        {},
        {strictModeEnabled: false},
      ),
    ).toEqual({
      enabled: true,
      source: 'item',
    });
    expect(resolveStrictMode({strictModeEnabled: false}, {}, {})).toEqual({
      enabled: false,
      source: 'item',
    });
  });

  it('lets a section override its module', () => {
    expect(
      resolveStrictMode(
        {},
        {strictModeEnabled: false},
        {strictModeEnabled: true},
      ),
    ).toEqual({
      enabled: false,
      source: 'section',
    });
    expect(
      resolveStrictMode(
        {},
        {strictModeEnabled: true},
        {strictModeEnabled: false},
      ),
    ).toEqual({
      enabled: true,
      source: 'section',
    });
  });

  it('prefers the item over its section', () => {
    expect(
      resolveStrictMode(
        {strictModeEnabled: true},
        {strictModeEnabled: false},
        {strictModeEnabled: false},
      ),
    ).toEqual({enabled: true, source: 'item'});
  });
});

describe('resolveStrictMode with a course mode', () => {
  it("reads a missing or 'both' course mode as the item > section > module chain", () => {
    for (const courseMode of [undefined, null, 'both'] as const) {
      expect(resolveStrictMode({}, {}, {}, courseMode)).toEqual({
        enabled: true,
        source: 'default',
      });
      expect(
        resolveStrictMode({}, {strictModeEnabled: false}, {}, courseMode),
      ).toEqual({enabled: false, source: 'section'});
    }
  });

  it("puts every item in strict mode in a 'strict' course, from course", () => {
    expect(
      resolveStrictMode(
        {strictModeEnabled: false},
        {strictModeEnabled: false},
        {strictModeEnabled: false},
        'strict',
      ),
    ).toEqual({enabled: true, source: 'course'});
  });

  it("takes every item out of strict mode in a 'study' course, from course", () => {
    expect(
      resolveStrictMode(
        {strictModeEnabled: true},
        {strictModeEnabled: true},
        {strictModeEnabled: true},
        'study',
      ),
    ).toEqual({enabled: false, source: 'course'});
  });
});
