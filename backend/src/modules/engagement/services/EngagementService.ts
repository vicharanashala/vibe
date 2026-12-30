import { inject, injectable } from 'inversify';
import { ForbiddenError, NotFoundError } from 'routing-controllers';
import type { IEngagementStore } from '../repositories/EngagementStore.js';
import { ENGAGEMENT_TYPES, EngagementEvent, SessionMeta } from '../types.js';
import { computeSummary } from './scoreEngine.js';

@injectable()
export class EngagementService {
  constructor(@inject(ENGAGEMENT_TYPES.Store) private readonly store: IEngagementStore) {}

  async record(meta: SessionMeta, events: EngagementEvent[]) {
    const saved = await this.store.saveSession(meta);
    // Checked after the atomic upsert so two users cannot race for one id.
    if (saved.userId !== meta.userId) {
      throw new ForbiddenError('This session belongs to another user');
    }
    return { accepted: await this.store.addEvents(meta.sessionId, events) };
  }

  async getSession(sessionId: string) {
    const session = await this.store.getSession(sessionId);
    if (!session) throw new NotFoundError('Session not found');
    return session;
  }

  async summarise(session: SessionMeta) {
    const events = await this.store.getEvents(session.sessionId);
    return computeSummary(session.sessionId, session.durationMs, events);
  }
}
