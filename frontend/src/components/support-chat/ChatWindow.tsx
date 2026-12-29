import React, { useState, useEffect, useRef } from 'react';
import { Send, ThumbsUp, ThumbsDown, Loader } from 'lucide-react';
import MessageBubble from './MessageBubble';
import EscalationForm from './EscalationForm';
import useSupportChat from '@/hooks/useSupportChat';
import { useAuthStore } from '@/store/auth-store';
import { ChatMessage, mapHistoryToMessages } from './chatHistory';

interface ChatWindowProps {
  courseId?: string;
  courseVersionId?: string;
  cohortId?: string;
  onNewMessage?: () => void;
}

const EMPTY_RATED_IDS = new Set<string>();

function isActiveUserSession(
  isMounted: boolean,
  currentEpoch: number,
  requestEpoch: number,
  ownerUserId?: string
): boolean {
  const { isAuthenticated, user } = useAuthStore.getState();
  return (
    isMounted &&
    currentEpoch === requestEpoch &&
    isAuthenticated &&
    (ownerUserId === undefined || user?.uid === ownerUserId)
  );
}

export default function ChatWindow({
  courseId,
  courseVersionId,
  cohortId,
  onNewMessage,
}: ChatWindowProps) {
  const userId = useAuthStore((state) => state.user?.uid);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [ratedQuestionIds, setRatedQuestionIds] = useState<Set<string>>(
    () => new Set()
  );
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevUserIdRef = useRef<string | undefined>(userId);
  const sessionEpochRef = useRef(0);
  const isMountedRef = useRef(true);
  const { sendMessage, getHistory, rateResolution } = useSupportChat();

  const userSwitched = prevUserIdRef.current !== userId;
  const visibleMessages = isAuthenticated && !userSwitched ? messages : [];
  const visibleRatedQuestionIds =
    isAuthenticated && !userSwitched ? ratedQuestionIds : EMPTY_RATED_IDS;
  const visibleInput = isAuthenticated && !userSwitched ? input : '';
  const visibleLoading = isAuthenticated && !userSwitched && loading;
  const visibleHistoryLoading =
    isAuthenticated && (historyLoading || userSwitched);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [visibleMessages.length]);

  useEffect(() => {
    try {
      localStorage.removeItem('support_chat_history');
    } catch {
      // Ignore storage errors
    }

    if (!isAuthenticated || prevUserIdRef.current !== userId) {
      sessionEpochRef.current += 1;
      setMessages([]);
      setRatedQuestionIds(new Set());
      setInput('');
      setLoading(false);
    }
    prevUserIdRef.current = userId;

    if (!isAuthenticated) {
      setHistoryLoading(false);
      return;
    }

    let cancelled = false;
    const requestEpoch = sessionEpochRef.current;
    const ownerUserId = useAuthStore.getState().user?.uid;
    setHistoryLoading(true);

    const loadHistory = async () => {
      try {
        const data = await getHistory(50, ownerUserId);
        if (
          cancelled ||
          !isActiveUserSession(
            isMountedRef.current,
            sessionEpochRef.current,
            requestEpoch,
            ownerUserId
          )
        ) {
          return;
        }
        const mapped = mapHistoryToMessages(data?.questions ?? []);
        setMessages(mapped.messages);
        setRatedQuestionIds(mapped.ratedQuestionIds);
      } catch (error) {
        if (
          cancelled ||
          !isActiveUserSession(
            isMountedRef.current,
            sessionEpochRef.current,
            requestEpoch,
            ownerUserId
          )
        ) {
          return;
        }
        console.error('Failed to load chat history:', error);
        setMessages([]);
      } finally {
        if (
          !cancelled &&
          isActiveUserSession(
            isMountedRef.current,
            sessionEpochRef.current,
            requestEpoch,
            ownerUserId
          )
        ) {
          setHistoryLoading(false);
        }
      }
    };

    loadHistory();
    return () => {
      cancelled = true;
      sessionEpochRef.current += 1;
    };
  }, [getHistory, userId, isAuthenticated]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();

    const liveAuth = useAuthStore.getState();
    const questionText = visibleInput.trim();
    if (
      !questionText ||
      visibleLoading ||
      visibleHistoryLoading ||
      !liveAuth.isAuthenticated ||
      (userId !== undefined && liveAuth.user?.uid !== userId)
    ) {
      return;
    }

    const requestEpoch = sessionEpochRef.current;
    const ownerUserId = liveAuth.user?.uid;
    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}`,
      type: 'user',
      text: questionText,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setLoading(true);
    onNewMessage?.();

    try {
      const response = await sendMessage(
        questionText,
        courseId,
        courseVersionId,
        cohortId,
        ownerUserId
      );
      if (
        !isActiveUserSession(
          isMountedRef.current,
          sessionEpochRef.current,
          requestEpoch,
          ownerUserId
        )
      ) {
        return;
      }

      const botMessage: ChatMessage = {
        id: `msg-${Date.now()}-bot`,
        type: 'bot',
        text: response.response,
        timestamp: new Date(),
        faqId: response.faqId,
        isFromFAQ: response.isFromFAQ,
        confidence: response.confidence,
        isEscalated: response.isEscalated,
        source: response.source,
        canRate: response.isFromFAQ,
        questionId: response.questionId,
      };

      setMessages((prev) => [...prev, botMessage]);
    } catch {
      if (
        !isActiveUserSession(
          isMountedRef.current,
          sessionEpochRef.current,
          requestEpoch,
          ownerUserId
        )
      ) {
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-error`,
          type: 'bot',
          text: 'Sorry, something went wrong. Please try again.',
          timestamp: new Date(),
        },
      ]);
    } finally {
      if (
        isActiveUserSession(
          isMountedRef.current,
          sessionEpochRef.current,
          requestEpoch,
          ownerUserId
        )
      ) {
        setLoading(false);
      }
    }
  };

  const handleRate = async (
    questionId: string | undefined,
    rating: 'helpful' | 'not_helpful'
  ) => {
    const liveAuth = useAuthStore.getState();
    if (
      !questionId ||
      visibleRatedQuestionIds.has(questionId) ||
      !liveAuth.isAuthenticated ||
      (userId !== undefined && liveAuth.user?.uid !== userId)
    ) {
      return;
    }

    const requestEpoch = sessionEpochRef.current;
    const ownerUserId = liveAuth.user?.uid;

    try {
      await rateResolution(questionId, rating, ownerUserId);
      if (
        !isActiveUserSession(
          isMountedRef.current,
          sessionEpochRef.current,
          requestEpoch,
          ownerUserId
        )
      ) {
        return;
      }
      setRatedQuestionIds((prev) => new Set([...prev, questionId]));
    } catch (error) {
      if (
        isActiveUserSession(
          isMountedRef.current,
          sessionEpochRef.current,
          requestEpoch,
          ownerUserId
        )
      ) {
        console.error('Failed to rate resolution:', error);
      }
    }
  };

  return (
    <div className='flex flex-col h-full'>
      {/* Header */}
      <div className='bg-blue-600 text-white px-4 py-3 rounded-t-lg'>
        <h3 className='font-semibold text-sm'>Support Assistant</h3>
        <p className='text-xs opacity-90'>Ask about technical issues</p>
      </div>

      {/* Messages Container */}
      <div className='flex-1 overflow-y-auto p-4 space-y-3 bg-muted/30'>
        {visibleHistoryLoading && visibleMessages.length === 0 && (
          <div className='h-full flex items-center justify-center gap-2 text-xs text-muted-foreground'>
            <Loader className='w-4 h-4 animate-spin' />
            <span>Loading chat history...</span>
          </div>
        )}

        {!visibleHistoryLoading && visibleMessages.length === 0 && (
          <div className='h-full flex items-center justify-center text-center'>
            <div className='space-y-2'>
              <p className='text-sm text-foreground'>
                👋 Welcome! Ask me anything about:
              </p>
              <ul className='text-xs text-muted-foreground space-y-1'>
                <li>• Login & enrollment issues</li>
                <li>• Video playback problems</li>
                <li>• Proctoring requirements</li>
                <li>• Course navigation</li>
              </ul>
            </div>
          </div>
        )}

        {visibleMessages.map((msg) => (
          <div key={msg.id} className='space-y-2'>
            <MessageBubble message={msg} />

            {msg.canRate &&
              msg.questionId &&
              !visibleRatedQuestionIds.has(msg.questionId) && (
                <div className='flex gap-2 ml-8 mt-2'>
                  <button
                    onClick={() => handleRate(msg.questionId, 'helpful')}
                    className='inline-flex items-center gap-1 text-xs bg-background border border-border rounded px-2 py-1 hover:bg-green-50 dark:hover:bg-green-950/40 hover:border-green-400 text-muted-foreground hover:text-foreground'
                  >
                    <ThumbsUp className='w-3 h-3' />
                    Helpful
                  </button>
                  <button
                    onClick={() => handleRate(msg.questionId, 'not_helpful')}
                    className='inline-flex items-center gap-1 text-xs bg-background border border-border rounded px-2 py-1 hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-400 text-muted-foreground hover:text-foreground'
                  >
                    <ThumbsDown className='w-3 h-3' />
                    Not helpful
                  </button>
                </div>
              )}

            {msg.isEscalated && msg.questionId && (
              <EscalationForm
                questionId={msg.questionId}
                page={window.location.pathname}
                initialSubmitted={Boolean(msg.hasEscalationReport)}
              />
            )}
          </div>
        ))}

        {visibleLoading && (
          <div className='flex gap-2'>
            <div className='w-8 h-8 rounded-lg bg-muted flex items-center justify-center'>
              <Loader className='w-4 h-4 animate-spin text-muted-foreground' />
            </div>
            <div className='text-xs text-muted-foreground self-center'>
              Searching for answer...
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Form */}
      <form
        onSubmit={handleSendMessage}
        className='border-t border-border p-3 bg-background rounded-b-lg'
      >
        <div className='flex gap-2'>
          <input
            type='text'
            value={visibleInput}
            onChange={(e) => setInput(e.target.value)}
            placeholder='Type your question...'
            disabled={visibleLoading || visibleHistoryLoading}
            className='flex-1 px-3 py-2 border border-input rounded text-sm text-foreground bg-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-muted disabled:text-muted-foreground'
          />
          <button
            type='submit'
            disabled={
              visibleLoading || visibleHistoryLoading || !visibleInput.trim()
            }
            className='px-3 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors'
          >
            <Send className='w-4 h-4' />
          </button>
        </div>
      </form>
    </div>
  );
}
