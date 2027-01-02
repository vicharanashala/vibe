import {HttpError} from 'routing-controllers';

export interface LessonChatClient {
  isConfigured(): boolean;
  askText(system: string, question: string, maxTokens: number): Promise<string>;
}

// A provider is selected once at startup. Never forward lesson content to a
// second provider on failure or reuse the screening module's JSON-only mode.
export function selectLessonClient(
  minimax: LessonChatClient,
  config: NodeJS.ProcessEnv = process.env,
): LessonChatClient {
  const provider = config.LESSON_CHAT_PROVIDER?.trim().toLowerCase() || 'minimax';
  if (provider === 'minimax') return minimax;
  if (provider !== 'groq') throw new Error('Unsupported LESSON_CHAT_PROVIDER');

  const key = config.GROQ_API_KEY?.trim();
  const model = config.LESSON_CHAT_MODEL?.trim() || 'openai/gpt-oss-20b';
  return {
    isConfigured: () => Boolean(key),
    async askText(system, question, maxTokens) {
      if (!key) throw new HttpError(503, 'Lesson chat is not configured.');
      const result = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          model,
          messages: [{role: 'system', content: system}, {role: 'user', content: question}],
          max_completion_tokens: maxTokens,
          temperature: 0.3,
        }),
      });
      if (result.status === 429) {
        throw new HttpError(429, 'Lesson chat is busy. Please wait a minute and try again.');
      }
      if (!result.ok) throw new Error('Groq request failed');
      const data = await result.json() as {choices?: {message?: {content?: string}}[]};
      const answer = data.choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) throw new Error('Empty Groq answer');
      return answer.trim();
    },
  };
}
