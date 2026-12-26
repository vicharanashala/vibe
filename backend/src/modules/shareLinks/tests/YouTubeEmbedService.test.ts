// models.ts pulls in class-transformer decorators, which need the metadata
// polyfill loaded first — same first line as every other suite here.
import 'reflect-metadata';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  parseYouTubeJson3Captions,
  YouTubeEmbedFailure,
  YouTubeEmbedService,
} from '../services/YouTubeEmbedService.js';

const service = new YouTubeEmbedService();

function mockOembed(status: number, body: unknown = {}) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as Response);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('YouTubeEmbedService.extractVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
  ])('reads the id out of %s', (url, expected) => {
    expect(service.extractVideoId(url)).toBe(expected);
  });

  it.each([
    'https://vimeo.com/12345',
    'https://www.youtube.com/watch?v=tooshort',
    'not a url at all',
    'https://www.youtube.com/',
  ])('rejects %s', url => {
    expect(service.extractVideoId(url)).toBeNull();
  });
});

describe('YouTubeEmbedService.check', () => {
  it('accepts an embeddable video and returns its title', async () => {
    mockOembed(200, {title: 'A lecture'});

    const result = await service.check(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );

    expect(result).toMatchObject({
      embeddable: true,
      videoId: 'dQw4w9WgXcQ',
      title: 'A lecture',
    });
  });

  it('rejects a non-YouTube link before calling out to YouTube', async () => {
    const fetchSpy = mockOembed(200);

    const result = await service.check('https://vimeo.com/12345');

    expect(result.embeddable).toBe(false);
    expect(result.reason).toBe(YouTubeEmbedFailure.INVALID_URL);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a deleted video as not found', async () => {
    mockOembed(404);

    const result = await service.check(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );

    expect(result.embeddable).toBe(false);
    expect(result.reason).toBe(YouTubeEmbedFailure.NOT_FOUND);
    expect(result.message).toBeTruthy();
  });

  it.each([401, 403])(
    'reports embedding as disabled on %i',
    async status => {
      mockOembed(status);

      const result = await service.check('https://youtu.be/dQw4w9WgXcQ');

      expect(result.embeddable).toBe(false);
      expect(result.reason).toBe(YouTubeEmbedFailure.EMBEDDING_DISABLED);
    },
  );

  it('never claims a video is embeddable when YouTube is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

    const result = await service.check('https://youtu.be/dQw4w9WgXcQ');

    // Failing open here would send links out for a video that may not play.
    expect(result.embeddable).toBe(false);
    expect(result.reason).toBe(YouTubeEmbedFailure.CHECK_FAILED);
  });

  it('carries a message the instructor can act on for every failure', async () => {
    mockOembed(401);

    const result = await service.check('https://youtu.be/dQw4w9WgXcQ');

    expect(result.message).toMatch(/embedding/i);
  });
});

describe('parseYouTubeJson3Captions', () => {
  it('extracts timed text cues and skips blank append events', () => {
    const cues = parseYouTubeJson3Captions([
      {
        tStartMs: 560,
        dDurationMs: 2400,
        segs: [{utf8: 'hello'}, {utf8: ' world'}],
      },
      {tStartMs: 2000, dDurationMs: 500, segs: [{utf8: '\n'}]},
      {tStartMs: 3000, dDurationMs: 2000, segs: [{utf8: 'second\nline'}]},
    ]);

    expect(cues).toEqual([
      {start: 0.56, end: 2.96, text: 'hello world'},
      {start: 3, end: 5, text: 'second\nline'},
    ]);
  });
});

describe('YouTubeEmbedService.getCaptions', () => {
  it('prefers manual English track over ASR, forces json3, and caches the result', async () => {
    const svc = new YouTubeEmbedService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                {
                  languageCode: 'en',
                  kind: 'asr',
                  baseUrl:
                    'https://www.youtube.com/api/timedtext?v=QJNwK2uJyGs&kind=asr',
                },
                {
                  languageCode: 'en',
                  baseUrl:
                    'https://www.youtube.com/api/timedtext?v=QJNwK2uJyGs',
                },
              ],
            },
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          events: [
            {
              tStartMs: 1000,
              dDurationMs: 2500,
              segs: [{utf8: 'Manual caption'}],
            },
          ],
        }),
      } as Response);

    const first = await svc.getCaptions('QJNwK2uJyGs');
    const second = await svc.getCaptions('QJNwK2uJyGs');

    expect(first).toEqual([{start: 1, end: 3.5, text: 'Manual caption'}]);
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondCallUrl = String(fetchSpy.mock.calls[1][0]);
    expect(secondCallUrl).toContain('fmt=json3');
    expect(secondCallUrl).not.toContain('kind=asr');
  });

  it('returns an empty list for invalid ids or network errors', async () => {
    const svc = new YouTubeEmbedService();
    expect(await svc.getCaptions('bad')).toEqual([]);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    expect(await svc.getCaptions('QJNwK2uJyGs')).toEqual([]);
  });

  it('keeps at most 500 videos in the cache, dropping the oldest', async () => {
    const svc = new YouTubeEmbedService();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ok: false} as Response);
    const id = (n: number) => `video${String(n).padStart(6, '0')}`;
    for (let n = 0; n <= 500; n++) await svc.getCaptions(id(n));

    fetchSpy.mockClear();
    await svc.getCaptions(id(1));
    expect(fetchSpy).not.toHaveBeenCalled();
    await svc.getCaptions(id(0));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
