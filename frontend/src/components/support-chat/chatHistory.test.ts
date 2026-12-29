import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FAQCategory,
  ISupportQuestion,
  ResolutionRating,
  SupportQuestionStatus,
} from '@/modules/supportChat/types';
import type { User } from '@/types/auth.types';

const memoryStorage = vi.hoisted(() => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, String(value)),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
});

import { useAuthStore } from '@/store/auth-store';
import useSupportChat from '@/hooks/useSupportChat';
import ChatWidget from './ChatWidget';
import ChatWindow from './ChatWindow';
import {
  ESCALATED_FALLBACK_TEXT,
  PENDING_RESPONSE_TEXT,
  mapHistoryToMessages,
} from './chatHistory';

const makeQuestion = (
  overrides: Partial<ISupportQuestion> = {}
): ISupportQuestion => ({
  _id: 'q1',
  userId: 'u1',
  question: 'Default question?',
  status: SupportQuestionStatus.PENDING,
  learnersSeenResponse: false,
  createdAt: '2026-08-22T10:00:00.000Z',
  updatedAt: '2026-08-22T10:00:00.000Z',
  ...overrides,
});

const makeUser = (uid: string): User => ({
  uid,
  email: `${uid}@example.com`,
  name: uid,
  role: 'student',
});

describe('mapHistoryToMessages', () => {
  it('orders newest-first history chronologically and restores FAQ answers & ratings', () => {
    const { messages, ratedQuestionIds } = mapHistoryToMessages([
      makeQuestion({
        _id: 'q-newer',
        question: 'Second question',
        matchedFaqId: 'faq-2',
        faqAnswer: 'Second answer',
        status: SupportQuestionStatus.ANSWERED,
        createdAt: '2026-08-22T10:05:00.000Z',
      }),
      makeQuestion({
        _id: 'q-older',
        question: 'First question',
        matchedFaqId: 'faq-1',
        faqAnswer: 'Click Reset Password.',
        faqSource: 'From our FAQ (Added on 8/1/2026)',
        status: SupportQuestionStatus.ANSWERED,
        resolutionRating: ResolutionRating.HELPFUL,
        createdAt: '2026-08-22T10:00:00.000Z',
      }),
    ]);

    expect(messages.map((m) => m.text)).toEqual([
      'First question',
      'Click Reset Password.',
      'Second question',
      'Second answer',
    ]);
    expect(ratedQuestionIds).toEqual(new Set(['q-older']));
    expect(messages[1]).toMatchObject({
      isFromFAQ: true,
      source: 'From our FAQ (Added on 8/1/2026)',
      canRate: false,
    });
    expect(messages[3]).toMatchObject({ isFromFAQ: true, canRate: true });
  });

  it('maps escalated (with/without report), admin-answered, resolved, and pending statuses', () => {
    const { messages } = mapHistoryToMessages([
      makeQuestion({
        _id: 'q-esc-submitted',
        status: SupportQuestionStatus.ESCALATED,
        escalation: {
          category: FAQCategory.TECHNICAL,
          details: 'Video stops at 2:00',
          submittedAt: '2026-08-22T10:02:00.000Z',
        },
      }),
      makeQuestion({
        _id: 'q-esc-open',
        status: SupportQuestionStatus.ESCALATED,
        createdAt: '2026-08-22T10:03:00.000Z',
      }),
      makeQuestion({
        _id: 'q-admin',
        status: SupportQuestionStatus.ANSWERED,
        createdAt: '2026-08-22T10:04:00.000Z',
        adminResponse: {
          respondedBy: 'admin-1',
          response: 'We cleared your attempt lock.',
          responseAt: '2026-08-22T10:10:00.000Z',
        },
      }),
      makeQuestion({
        _id: 'q-ans-only',
        status: SupportQuestionStatus.ANSWERED,
        createdAt: '2026-08-22T10:05:00.000Z',
      }),
      makeQuestion({
        _id: 'q-res',
        status: SupportQuestionStatus.RESOLVED,
        createdAt: '2026-08-22T10:06:00.000Z',
      }),
      makeQuestion({
        _id: 'q-pend',
        status: SupportQuestionStatus.PENDING,
        createdAt: '2026-08-22T10:07:00.000Z',
      }),
    ]);

    expect(messages[1]).toMatchObject({
      text: ESCALATED_FALLBACK_TEXT,
      isEscalated: true,
      hasEscalationReport: true,
    });
    expect(messages[3]).toMatchObject({
      text: ESCALATED_FALLBACK_TEXT,
      isEscalated: true,
      hasEscalationReport: false,
    });
    expect(messages[5]).toMatchObject({
      text: 'We cleared your attempt lock.',
      source: 'Support Team',
      isEscalated: false,
      canRate: true,
    });
    expect(messages[7]).toMatchObject({
      text: 'This question has been answered.',
      isEscalated: false,
    });
    expect(messages[9]).toMatchObject({
      text: 'This support request has been marked as resolved.',
      isEscalated: false,
    });
    expect(messages[11]).toMatchObject({
      text: PENDING_RESPONSE_TEXT,
      isEscalated: false,
    });
    expect(messages[11].canRate).toBeUndefined();
  });

  it('falls back safely when a matched FAQ answer is unavailable', () => {
    const { messages } = mapHistoryToMessages([
      makeQuestion({
        _id: 'q-missing-faq',
        matchedFaqId: 'deleted-faq-id',
        status: SupportQuestionStatus.ANSWERED,
      }),
    ]);

    expect(messages[1]).toMatchObject({
      type: 'bot',
      text: 'This question was answered from our FAQ.',
      isFromFAQ: true,
      canRate: true,
    });
  });
});

describe('support chat isolation and cache cleanup', () => {
  beforeEach(() => {
    memoryStorage.clear();
    useAuthStore.getState().clearUser();
  });

  it('clears legacy support_chat_history on clearUser() and hides ChatWidget when logged out', () => {
    memoryStorage.setItem('support_chat_history', '[{"text":"secret"}]');
    useAuthStore.getState().setUser(makeUser('student-a'));
    useAuthStore.getState().setToken('token-a');

    useAuthStore.getState().clearUser();

    expect(memoryStorage.getItem('support_chat_history')).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(renderToStaticMarkup(React.createElement(ChatWidget))).not.toContain(
      'Support Assistant'
    );
    expect(renderToStaticMarkup(React.createElement(ChatWindow))).toContain(
      'Support Assistant'
    );
  });

  it('keeps same-user token refresh valid while blocking stale cross-user or logged-out dispatches', async () => {
    let api!: ReturnType<typeof useSupportChat>;
    function Harness() {
      api = useSupportChat();
      return null;
    }
    renderToStaticMarkup(React.createElement(Harness));

    Object.defineProperty(globalThis, 'window', {
      value: { location: { pathname: '/student' } },
      configurable: true,
      writable: true,
    });

    const fetchSpy = vi.fn(async () => ({
      ok: true,
      json: async () => ({ total: 0, questions: [] }),
    }));
    vi.stubGlobal('fetch', fetchSpy);

    useAuthStore.getState().setUser(makeUser('student-a'));
    useAuthStore.getState().setToken('token-a-1');
    // Same-user refresh retains uid and sends updated token
    useAuthStore.getState().setToken('token-a-2');

    await api.getHistory(50, 'student-a');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/support/chat/history?limit=50'),
      { headers: { Authorization: 'Bearer token-a-2' } }
    );

    // Account switch before request dispatch must reject and never call fetch
    fetchSpy.mockClear();
    useAuthStore.getState().setUser(makeUser('student-b'));
    useAuthStore.getState().setToken('token-b');

    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authenticated user mismatch'
    );
    await expect(
      api.sendMessage('hi', undefined, undefined, undefined, 'student-a')
    ).rejects.toThrow('Authenticated user mismatch');
    await expect(
      api.submitEscalation(
        'q-a',
        { category: FAQCategory.TECHNICAL, details: 'Over ten characters' },
        'student-a'
      )
    ).rejects.toThrow('Authenticated user mismatch');
    await expect(
      api.rateResolution('q-a', 'helpful', 'student-a')
    ).rejects.toThrow('Authenticated user mismatch');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Logged-out user sends no Authorization header
    useAuthStore.getState().clearUser();
    await api.getHistory(50);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/support/chat/history?limit=50'),
      { headers: {} }
    );

    vi.unstubAllGlobals();
  });
});
