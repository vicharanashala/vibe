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
import useSupportChat, {
  getVerifiedUserId,
  isSameAuthenticatedUser,
} from '@/hooks/useSupportChat';
import ChatWidget from './ChatWidget';
import ChatWindow from './ChatWindow';
import {
  ESCALATED_FALLBACK_TEXT,
  PENDING_RESPONSE_TEXT,
  isActiveUserSession,
  loadValidatedChatHistory,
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

const makeJwtToken = (payload: Record<string, unknown>): string => {
  const encode = (value: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}.sig`;
};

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

  it('keeps same-user token refresh valid while failing closed on missing, empty, logged-out, or mismatched UID', async () => {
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

    // Valid user with matching expectedUserId and same-user token refresh
    useAuthStore.getState().setUser(makeUser('student-a'));
    useAuthStore.getState().setToken('token-a-1');
    useAuthStore.getState().setToken('token-a-2');

    await api.getHistory(50, 'student-a');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/support/chat/history?limit=50'),
      { headers: { Authorization: 'Bearer token-a-2' } }
    );
    await api.getHistory(50);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Mismatched expectedUserId rejects before fetch
    fetchSpy.mockClear();
    useAuthStore.getState().setUser(makeUser('student-b'));
    useAuthStore.getState().setToken('token-b');

    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authenticated user mismatch'
    );
    await expect(api.getQuestion('q-a', 'student-a')).rejects.toThrow(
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

    // Logged-out user rejects whether expectedUserId is supplied or omitted
    useAuthStore.getState().clearUser();
    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(api.getHistory(50)).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(
      api.sendMessage('hi', undefined, undefined, undefined, 'student-a')
    ).rejects.toThrow('Authenticated user identity is missing');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Authenticated flag/token without user object must reject
    useAuthStore.getState().setToken('orphan-token');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(getVerifiedUserId()).toBeNull();
    expect(isActiveUserSession(true, 0, 0, undefined)).toBe(false);
    expect(renderToStaticMarkup(React.createElement(ChatWidget))).not.toContain(
      'Support Assistant'
    );
    expect(renderToStaticMarkup(React.createElement(ChatWindow))).toContain(
      'disabled=""'
    );
    await expect(api.getHistory(50)).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Empty / whitespace UID must reject across guards and operations
    useAuthStore.getState().setUser({ ...makeUser(''), uid: '' });
    expect(getVerifiedUserId()).toBeNull();
    expect(isSameAuthenticatedUser('')).toBe(false);
    expect(renderToStaticMarkup(React.createElement(ChatWidget))).not.toContain(
      'Support Assistant'
    );
    await expect(api.getHistory(50)).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(api.getHistory(50, '')).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(api.rateResolution('q-1', 'helpful')).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    await expect(
      api.submitEscalation('q-1', {
        category: FAQCategory.TECHNICAL,
        details: 'Over ten characters',
      })
    ).rejects.toThrow('Authenticated user identity is missing');

    useAuthStore.getState().setUser({ ...makeUser('   '), uid: '   ' });
    expect(getVerifiedUserId()).toBeNull();
    await expect(api.sendMessage('hi')).rejects.toThrow(
      'Authenticated user identity is missing'
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Missing, empty, or whitespace tokens with valid user must reject before fetch
    fetchSpy.mockClear();
    useAuthStore.getState().setUser(makeUser('student-a'));
    memoryStorage.removeItem('firebase-auth-token');
    useAuthStore.setState({ token: null, isAuthenticated: true });
    expect(useAuthStore.getState().isAuthenticated).toBe(true);

    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authentication token is missing'
    );
    await expect(
      api.sendMessage('hi', undefined, undefined, undefined, 'student-a')
    ).rejects.toThrow('Authentication token is missing');
    await expect(api.getQuestion('q-a', 'student-a')).rejects.toThrow(
      'Authentication token is missing'
    );
    await expect(
      api.submitEscalation(
        'q-a',
        { category: FAQCategory.TECHNICAL, details: 'Over ten characters' },
        'student-a'
      )
    ).rejects.toThrow('Authentication token is missing');
    await expect(
      api.rateResolution('q-a', 'helpful', 'student-a')
    ).rejects.toThrow('Authentication token is missing');

    useAuthStore.setState({ token: '', isAuthenticated: true });
    memoryStorage.setItem('firebase-auth-token', '   ');
    await expect(api.getHistory(50, 'student-a')).rejects.toThrow(
      'Authentication token is missing'
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Empty store token falls back cleanly only when localStorage JWT belongs to current user
    const fallbackJwtA = makeJwtToken({ user_id: 'student-a', sub: 'student-a' });
    memoryStorage.setItem('firebase-auth-token', fallbackJwtA);
    await api.getHistory(50, 'student-a');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/support/chat/history?limit=50'),
      { headers: { Authorization: `Bearer ${fallbackJwtA}` } }
    );

    // Reject stale Student A localStorage token (or opaque fallback) when Student B is logged in
    fetchSpy.mockClear();
    useAuthStore.getState().setUser(makeUser('student-b'));
    useAuthStore.setState({ token: null, isAuthenticated: true });
    memoryStorage.setItem('firebase-auth-token', fallbackJwtA);
    await expect(api.getHistory(50, 'student-b')).rejects.toThrow(
      'Authentication token does not match authenticated user'
    );
    useAuthStore.setState({ token: '', isAuthenticated: true });
    await expect(api.getHistory(50, 'student-b')).rejects.toThrow(
      'Authentication token does not match authenticated user'
    );
    memoryStorage.setItem('firebase-auth-token', 'opaque-unverified-token');
    await expect(api.getHistory(50, 'student-b')).rejects.toThrow(
      'Authentication token does not match authenticated user'
    );

    // Reject mismatched JWT held directly in store token or conflicting claims
    useAuthStore.getState().setToken(fallbackJwtA);
    await expect(
      api.sendMessage('hi', undefined, undefined, undefined, 'student-b')
    ).rejects.toThrow('Authentication token does not match authenticated user');
    const conflictingJwt = makeJwtToken({
      user_id: 'student-a',
      sub: 'student-b',
    });
    useAuthStore.getState().setToken(conflictingJwt);
    await expect(api.getHistory(50, 'student-b')).rejects.toThrow(
      'Authentication token does not match authenticated user'
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid matching JWT for Student B succeeds
    const validJwtB = makeJwtToken({ user_id: 'student-b', sub: 'student-b' });
    useAuthStore.getState().setToken(validJwtB);
    await api.getHistory(50, 'student-b');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/support/chat/history?limit=50'),
      { headers: { Authorization: `Bearer ${validJwtB}` } }
    );

    vi.unstubAllGlobals();
  });

  it('drops pending history responses on logout or account switch so old messages never appear', async () => {
    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    // Scenario 1: Logout while history request is pending
    useAuthStore.getState().setUser(makeUser('student-a'));
    useAuthStore.getState().setToken('token-a');

    const logoutPending = deferred<{
      total: number;
      questions: ISupportQuestion[];
    }>();
    const epochRef = { current: 1 };
    const mountedRef = { current: true };
    const appliedA = vi.fn();
    const errorA = vi.fn();
    const finishedA = vi.fn();

    const loadAOnLogout = loadValidatedChatHistory({
      ownerUserId: 'student-a',
      requestEpoch: 1,
      sessionEpochRef: epochRef,
      isMountedRef: mountedRef,
      isCancelled: () => false,
      getHistory: vi.fn(() => logoutPending.promise),
      onSuccess: appliedA,
      onError: errorA,
      onFinish: finishedA,
    });

    useAuthStore.getState().clearUser();
    logoutPending.resolve({
      total: 1,
      questions: [
        makeQuestion({
          _id: 'q-a-secret',
          userId: 'student-a',
          question: 'Student A secret question',
          matchedFaqId: 'faq-a',
          faqAnswer: 'Student A secret answer',
          status: SupportQuestionStatus.ANSWERED,
        }),
      ],
    });
    await loadAOnLogout;

    expect(appliedA).not.toHaveBeenCalled();
    expect(errorA).not.toHaveBeenCalled();
    expect(finishedA).not.toHaveBeenCalled();

    // Scenario 2: Account switch while old user's history request is pending
    // (tested even before React's effect epoch increments, then resolved after B loads)
    useAuthStore.getState().setUser(makeUser('student-a'));
    useAuthStore.getState().setToken('token-a');

    const switchPendingA = deferred<{
      total: number;
      questions: ISupportQuestion[];
    }>();
    const switchEpochRef = { current: 2 };
    let messagesInNewChat: string[] = [];
    const appliedSwitchA = vi.fn((mapped) => {
      messagesInNewChat = mapped.messages.map((m: { text: string }) => m.text);
    });
    const errorSwitchA = vi.fn();
    const finishedSwitchA = vi.fn();

    const loadAOnSwitch = loadValidatedChatHistory({
      ownerUserId: 'student-a',
      requestEpoch: 2,
      sessionEpochRef: switchEpochRef,
      isMountedRef: mountedRef,
      isCancelled: () => false,
      getHistory: vi.fn(() => switchPendingA.promise),
      onSuccess: appliedSwitchA,
      onError: errorSwitchA,
      onFinish: finishedSwitchA,
    });

    // Store switches to Student B synchronously while A is still pending
    useAuthStore.getState().setUser(makeUser('student-b'));
    useAuthStore.getState().setToken('token-b');

    // Also verify Student B loads B's own chat and A's late response cannot overwrite it
    switchEpochRef.current = 3;
    await loadValidatedChatHistory({
      ownerUserId: 'student-b',
      requestEpoch: 3,
      sessionEpochRef: switchEpochRef,
      isMountedRef: mountedRef,
      isCancelled: () => false,
      getHistory: vi.fn(async () => ({
        total: 1,
        questions: [
          makeQuestion({
            _id: 'q-b',
            userId: 'student-b',
            question: 'Student B question',
            matchedFaqId: 'faq-b',
            faqAnswer: 'Student B answer',
            status: SupportQuestionStatus.ANSWERED,
          }),
        ],
      })),
      onSuccess: (mapped) => {
        messagesInNewChat = mapped.messages.map((m) => m.text);
      },
      onError: vi.fn(),
      onFinish: vi.fn(),
    });

    // Student A's stale request resolves afterwards
    switchPendingA.resolve({
      total: 1,
      questions: [
        makeQuestion({
          _id: 'q-a-stale',
          userId: 'student-a',
          question: 'Student A stale question',
          matchedFaqId: 'faq-a',
          faqAnswer: 'Student A stale answer',
          status: SupportQuestionStatus.ANSWERED,
        }),
      ],
    });
    await loadAOnSwitch;

    expect(appliedSwitchA).not.toHaveBeenCalled();
    expect(errorSwitchA).not.toHaveBeenCalled();
    expect(finishedSwitchA).not.toHaveBeenCalled();
    expect(messagesInNewChat).toEqual([
      'Student B question',
      'Student B answer',
    ]);
    expect(messagesInNewChat).not.toContain('Student A stale question');
    expect(messagesInNewChat).not.toContain('Student A stale answer');
  });
});
