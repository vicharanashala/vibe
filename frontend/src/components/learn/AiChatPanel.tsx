import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AlertCircle, Loader2, Send, Sparkles } from 'lucide-react';
import useLessonChat, { type LessonChatContext } from '@/hooks/useLessonChat';

const MAX_QUESTION_LENGTH = 1000;
// Mirrors the backend validator so a one-character question cannot be sent
// only to come back as a validation error.
const MIN_QUESTION_LENGTH = 3;

type ChatRole = 'student' | 'ai';

type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
};

type Props = {
  /** The lesson currently open in the player. Null means no lesson is loaded. */
  lesson: LessonChatContext | null;
};

/**
 * In-lesson AI chat. The conversation is intentionally session-only: closing
 * the sheet unmounts the panel and clears the messages, which is the agreed
 * scope for this feature.
 */
export function AiChatPanel({ lesson }: Props) {
  const { sendMessage } = useLessonChat();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);

  // If the learner moves to another lesson while the sheet is open, the
  // conversation must not carry over: answers were grounded in the old lesson.
  const lessonId = lesson?.itemId ?? null;
  const activeLessonRef = useRef(lessonId);

  const nextId = (role: ChatRole) => {
    idRef.current += 1;
    return `${role}-${idRef.current}`;
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  useEffect(() => {
    if (activeLessonRef.current === lessonId) return;
    activeLessonRef.current = lessonId;
    setMessages([]);
    setInput('');
    setError(null);
    setLoading(false);
  }, [lessonId]);

  const canSend = Boolean(lesson) && input.trim().length >= MIN_QUESTION_LENGTH && !loading;

  const submitQuestion = async () => {
    const question = input.trim();
    if (question.length < MIN_QUESTION_LENGTH || loading || !lesson) return;
    const sentForLesson = lesson.itemId;

    const studentMessage: ChatMessage = {
      id: nextId('student'),
      role: 'student',
      text: question,
    };
    setMessages((prev) => [...prev, studentMessage]);
    setInput('');
    setError(null);
    setLoading(true);

    try {
      const result = await sendMessage(question, lesson);
      // Drop the answer if the learner switched lessons mid-request; it belongs
      // to the old lesson and would otherwise appear under the new one.
      if (activeLessonRef.current !== sentForLesson) return;
      const aiMessage: ChatMessage = {
        id: nextId('ai'),
        role: 'ai',
        text: result.response,
      };
      setMessages((prev) => [...prev, aiMessage]);
    } catch (err) {
      if (activeLessonRef.current !== sentForLesson) return;
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not get an answer right now. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitQuestion();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter inserts a newline. Ignore Enter while an IME
    // composition is in progress so non-Latin input is not submitted early.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) {
        void submitQuestion();
      }
    }
  };

  return (
    <div className="flex h-full flex-col p-6">
      <div className="mb-2 inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <Sparkles className="h-3 w-3" /> AI companion
      </div>

      <div className="mb-4 flex items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-ai/15 text-ai">
          <Sparkles className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">AI chat</h2>
          <p className="truncate text-xs text-muted-foreground">
            {lesson?.lessonTitle ? `About: ${lesson.lessonTitle}` : 'Ask about this lesson'}
          </p>
        </div>
      </div>

      <div
        className="flex-1 space-y-3 overflow-y-auto pr-1"
        role="log"
        aria-live="polite"
        aria-label="Lesson chat messages"
      >
        {messages.length === 0 && !loading && (
          <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/40 p-6 text-center">
            <Sparkles className="mb-2 h-6 w-6 text-ai" />
            <p className="text-sm font-medium">
              {lesson ? 'Ask anything about this lesson' : 'Open a lesson to ask a question'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {lesson
                ? 'I can explain the ideas in the lesson you are watching. Your chat stays here while this panel is open.'
                : 'Lesson chat needs a lesson in the player so answers can be grounded in it.'}
            </p>
          </div>
        )}

        {messages.map((message) => (
          <div
            key={message.id}
            className={`flex ${message.role === 'student' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                message.role === 'student'
                  ? 'rounded-br-sm bg-primary text-primary-foreground'
                  : 'rounded-bl-sm bg-muted text-foreground'
              }`}
            >
              {message.text}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start" aria-label="AI is typing">
            <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm bg-muted px-4 py-3 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-xs">Thinking about this lesson…</span>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 flex items-end gap-2 border-t border-border pt-3">
        <label htmlFor="lesson-chat-input" className="sr-only">
          Ask a question about this lesson
        </label>
        <textarea
          id="lesson-chat-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          rows={2}
          maxLength={MAX_QUESTION_LENGTH}
          disabled={!lesson || loading}
          placeholder={lesson ? 'Ask a question about this lesson…' : 'Open a lesson first'}
          className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Send message"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

export default AiChatPanel;
