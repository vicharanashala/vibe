import { inject, injectable } from 'inversify';
import { Collection } from 'mongodb';
import { MongoDatabase } from '#shared/database/providers/mongo/MongoDatabase.js';
import { GLOBAL_TYPES } from '#root/types.js';
import { EngagementEvent, SessionMeta } from '../types.js';
import { IEngagementStore } from './EngagementStore.js';

type SessionDoc = SessionMeta & { createdAt: Date };
type EventDoc = EngagementEvent & { sessionId: string; createdAt: Date };

/** Behavioural data is not kept indefinitely. */
const RETENTION_SECONDS = 90 * 24 * 60 * 60;

@injectable()
export class MongoEngagementStore implements IEngagementStore {
  private ready?: Promise<{ sessions: Collection<SessionDoc>; events: Collection<EventDoc> }>;

  constructor(@inject(GLOBAL_TYPES.Database) private readonly db: MongoDatabase) {}

  private collections() {
    this.ready ??= (async () => {
      const sessions = await this.db.getCollection<SessionDoc>('engagement_sessions');
      const events = await this.db.getCollection<EventDoc>('engagement_events');
      await sessions.createIndex({ sessionId: 1 }, { unique: true });
      await events.createIndex({ sessionId: 1, id: 1 }, { unique: true });
      await sessions.createIndex({ createdAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS });
      await events.createIndex({ createdAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS });
      return { sessions, events };
    })();
    return this.ready;
  }

  async getSession(sessionId: string) {
    const { sessions } = await this.collections();
    return sessions.findOne({ sessionId }, { projection: { _id: 0, createdAt: 0 } });
  }

  async saveSession({ durationMs, ...fixed }: SessionMeta) {
    const { sessions } = await this.collections();
    await sessions.updateOne(
      { sessionId: fixed.sessionId },
      { $setOnInsert: { ...fixed, createdAt: new Date() }, $max: { durationMs } },
      { upsert: true },
    );
    return this.getSession(fixed.sessionId);
  }

  async addEvents(sessionId: string, batch: EngagementEvent[]) {
    if (!batch.length) return 0;
    const { events } = await this.collections();
    const result = await events.bulkWrite(
      batch.map(e => ({
        updateOne: {
          filter: { sessionId, id: e.id },
          update: {
            $setOnInsert: {
              type: e.type,
              severity: e.severity,
              at: e.at,
              durationMs: e.durationMs,
              createdAt: new Date(),
            },
          },
          upsert: true,
        },
      })),
    );
    return result.upsertedCount;
  }

  async getEvents(sessionId: string) {
    const { events } = await this.collections();
    return events
      .find({ sessionId }, { projection: { _id: 0, sessionId: 0, createdAt: 0 } })
      .limit(5000)
      .toArray();
  }
}
