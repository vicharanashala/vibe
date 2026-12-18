import {afterEach, describe, expect, it, vi} from 'vitest';
import {selectLessonClient} from '../services/LessonChatClient.js';

describe('lesson chat provider', () => {
  const minimax = {isConfigured: () => true, askText: vi.fn()};
  const config = {LESSON_CHAT_PROVIDER: 'groq', GROQ_API_KEY: 'fake-test-key'};
  afterEach(() => { vi.unstubAllGlobals(); });

  it('defaults to the existing MiniMax client even when screening uses Groq', () => {
    expect(selectLessonClient(minimax, {GROQ_API_KEY: 'fake'})).toBe(minimax);
  });
  it('returns plain text and keeps the system and user messages separate', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({choices: [{message: {content: '  answer '}}]}));
    vi.stubGlobal('fetch', send);
    expect(await selectLessonClient(minimax, config).askText('rules', 'lesson', 1200)).toBe('answer');
    const [url, request] = send.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(JSON.parse(request.body)).toMatchObject({
      model: 'openai/gpt-oss-20b',
      messages: [{role: 'system', content: 'rules'}, {role: 'user', content: 'lesson'}],
    });
  });
  it('does not fall back when Groq is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {status: 429})));
    await expect(selectLessonClient(minimax, config).askText('rules', 'question', 100))
      .rejects.toMatchObject({httpCode: 429});
    expect(minimax.askText).not.toHaveBeenCalled();
  });
  it('requires the selected key', () => {
    expect(selectLessonClient(minimax, {LESSON_CHAT_PROVIDER: 'groq'}).isConfigured()).toBe(false);
  });
});
