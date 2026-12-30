import { injectable } from 'inversify';
import { EngagementEvent, SessionMeta } from '../types.js';
import { IEngagementStore } from './EngagementStore.js';

/** For tests and local demos. Data is lost on restart. */
@injectable()
export class MemoryEngagementStore implements IEngagementStore {
  private sessions = new Map<string, SessionMeta>();
  private events = new Map<string, Map<string, EngagementEvent>>();

  async getSession(sessionId: string) {
    return this.sessions.get(sessionId) ?? null;
  }

  async saveSession(meta: SessionMeta) {
    const existing = this.sessions.get(meta.sessionId);
    const saved = existing
      ? { ...existing, durationMs: Math.max(existing.durationMs, meta.durationMs) }
      : { ...meta };
    this.sessions.set(meta.sessionId, saved);
    return saved;
  }

  async addEvents(sessionId: string, events: EngagementEvent[]) {
    const stored = this.events.get(sessionId) ?? new Map<string, EngagementEvent>();
    const before = stored.size;
    for (const event of events) if (!stored.has(event.id)) stored.set(event.id, event);
    this.events.set(sessionId, stored);
    return stored.size - before;
  }

  async getEvents(sessionId: string) {
    return [...(this.events.get(sessionId)?.values() ?? [])];
  }
}
