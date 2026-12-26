import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import 'reflect-metadata';
import {indexesOnce} from '../providers/mongo/indexesOnce.js';
import {CourseRepository} from '../providers/mongo/repositories/CourseRepository.js';

describe('indexesOnce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates the indexes once, also for calls at the same time', async () => {
    const create = vi.fn().mockResolvedValue('ok');
    const ensure = indexesOnce('test', create);
    await Promise.all([ensure(), ensure(), ensure()]);
    await ensure();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('connection lost'))],
    [
      'throws',
      () => {
        throw new Error('connection lost');
      },
    ],
  ])(
    'never fails the caller when creating %s, and tries again later',
    async (_how, fail) => {
      const create = vi
        .fn()
        .mockImplementationOnce(fail)
        .mockResolvedValue('ok');
      const ensure = indexesOnce('test', create);
      await expect(ensure()).resolves.toBeUndefined();
      await ensure();
      expect(create).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(60_000);
      await ensure();
      await ensure();
      expect(create).toHaveBeenCalledTimes(2);
    },
  );
});

describe('CourseRepository indexes', () => {
  it('are declared once, however many queries run', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok');
    const collection = {createIndex, findOne: vi.fn().mockResolvedValue(null)};
    const db = {getCollection: async () => collection};
    // Only the database is used here, not the other dependencies.
    const repo: CourseRepository = Reflect.construct(CourseRepository, [db]);
    const id = '6ac6703d4ec7ef17228a73bd';
    for (let i = 0; i < 3; i++) await repo.read(id).catch(() => null);
    expect(collection.findOne.mock.calls.length).toBeGreaterThan(1);
    expect(createIndex).toHaveBeenCalledTimes(4);
  });
});
