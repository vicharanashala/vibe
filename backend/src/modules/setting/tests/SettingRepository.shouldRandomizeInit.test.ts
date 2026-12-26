import {describe, it, expect} from 'vitest';
import {ObjectId} from 'mongodb';
import {SettingRepository} from '#shared/database/providers/mongo/repositories/SettingRepository.js';

/**
 * shouldRandomize read the course settings collection without connecting it
 * first. When it was the repository's first call after the backend started,
 * the collection was still undefined, and opening a course version failed
 * with "Cannot read properties of undefined (reading 'findOne')".
 */

function makeRepository(settings: Record<string, unknown> | null) {
  const collection = {
    findOne: async () => settings,
    createIndex: async () => undefined,
  };
  const db = {getCollection: async () => collection};
  return new SettingRepository(db as never);
}

describe('SettingRepository.shouldRandomize', () => {
  const versionId = new ObjectId().toString();

  it('works as the first call after the backend starts', async () => {
    const repository = makeRepository({
      settings: {randomizeItems: true, linearProgressionEnabled: false},
    });

    await expect(repository.shouldRandomize(versionId)).resolves.toBe(true);
  });

  it('never randomizes a linear course', async () => {
    const repository = makeRepository({
      settings: {randomizeItems: true, linearProgressionEnabled: true},
    });

    await expect(repository.shouldRandomize(versionId)).resolves.toBe(false);
  });

  it('treats missing settings as not randomized', async () => {
    const repository = makeRepository(null);

    await expect(repository.shouldRandomize(versionId)).resolves.toBe(false);
  });
});
