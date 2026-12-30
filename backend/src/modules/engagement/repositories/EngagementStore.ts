import { EngagementEvent, SessionMeta } from '../types.js';

export interface IEngagementStore {
  getSession(sessionId: string): Promise<SessionMeta | null>;
  /** Creates the session once. Owner and lesson never change; duration only grows. */
  saveSession(meta: SessionMeta): Promise<SessionMeta>;
  /** Returns how many events were new. */
  addEvents(sessionId: string, events: EngagementEvent[]): Promise<number>;
  getEvents(sessionId: string): Promise<EngagementEvent[]>;
}
