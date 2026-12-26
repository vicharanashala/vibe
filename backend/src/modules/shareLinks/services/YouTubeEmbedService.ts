import 'reflect-metadata';
import {injectable} from 'inversify';
import type {YouTubeCaptionCue} from '../classes/validators/ShareLinkValidators.js';

export enum YouTubeEmbedFailure {
  INVALID_URL = 'INVALID_URL',
  NOT_FOUND = 'NOT_FOUND',
  PRIVATE = 'PRIVATE',
  EMBEDDING_DISABLED = 'EMBEDDING_DISABLED',
  AGE_OR_REGION_RESTRICTED = 'AGE_OR_REGION_RESTRICTED',
  CHECK_FAILED = 'CHECK_FAILED',
}

export interface YouTubeEmbedCheck {
  embeddable: boolean;
  videoId?: string;
  title?: string;
  reason?: YouTubeEmbedFailure;
  message?: string;
}

interface InnertubeCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

interface YouTubeJson3Event {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Array<{utf8?: string}>;
}

const CAPTION_CACHE_TTL_MS = 15 * 60 * 1000;
const CAPTION_EMPTY_TTL_MS = 60 * 1000;
const CAPTION_CACHE_MAX_VIDEOS = 500;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function pickCaptionTrack(
  tracks: readonly InnertubeCaptionTrack[],
): InnertubeCaptionTrack | undefined {
  const isEnglish = (t: InnertubeCaptionTrack) =>
    t.languageCode === 'en' || Boolean(t.languageCode?.startsWith('en-'));
  return (
    tracks.find(t => t.baseUrl && t.kind !== 'asr' && isEnglish(t)) ??
    tracks.find(t => t.baseUrl && t.kind !== 'asr') ??
    tracks.find(t => t.baseUrl && isEnglish(t)) ??
    tracks.find(t => Boolean(t.baseUrl))
  );
}

/** Parses YouTube `fmt=json3` timedtext events into clean subtitle cues. */
export function parseYouTubeJson3Captions(
  events: readonly YouTubeJson3Event[] | undefined,
): YouTubeCaptionCue[] {
  if (!Array.isArray(events)) return [];
  const cues: YouTubeCaptionCue[] = [];
  for (const event of events) {
    if (!Array.isArray(event.segs) || typeof event.tStartMs !== 'number') {
      continue;
    }
    const text = event.segs
      .map(seg => seg.utf8 ?? '')
      .join('')
      .replace(/[^\S\n]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
    if (!text) continue;
    const startMs = Math.max(0, event.tStartMs);
    const durationMs = Math.max(event.dDurationMs ?? 3000, 500);
    cues.push({
      start: Number((startMs / 1000).toFixed(3)),
      end: Number(((startMs + durationMs) / 1000).toFixed(3)),
      text,
    });
  }
  return cues;
}

const FAILURE_MESSAGES: Record<YouTubeEmbedFailure, string> = {
  [YouTubeEmbedFailure.INVALID_URL]:
    "That doesn't look like a YouTube video link. Paste a link of the form " +
    'https://www.youtube.com/watch?v=… or https://youtu.be/….',
  [YouTubeEmbedFailure.NOT_FOUND]:
    'This video no longer exists on YouTube, so it cannot be played or ' +
    'tracked inside ViBe. Use a different video.',
  [YouTubeEmbedFailure.PRIVATE]:
    'This video is private. Recipients would see an empty player and nothing ' +
    'would be tracked. Make it unlisted or public, or use a different video.',
  [YouTubeEmbedFailure.EMBEDDING_DISABLED]:
    "This video's owner has disabled embedding, so it cannot be played or " +
    'tracked inside ViBe. Use a different video, or upload it directly.',
  [YouTubeEmbedFailure.AGE_OR_REGION_RESTRICTED]:
    'This video is age- or region-restricted, so some recipients will not be ' +
    'able to play it and their watching will not be tracked.',
  [YouTubeEmbedFailure.CHECK_FAILED]:
    'ViBe could not reach YouTube to check this video. Try again before ' +
    'sending the links out.',
};

/**
 * Checks whether a pasted YouTube URL can actually be played inside ViBe.
 *
 * Playback goes through the YouTube embed, so a video YouTube refuses to embed
 * cannot be tracked either — and left unchecked, the failure surfaces to
 * recipients as a dead player *after* the links have been sent. Hence the
 * check runs at paste time and is surfaced to the instructor before any link
 * is generated.
 *
 * @category ShareLinks/Services
 */
@injectable()
export class YouTubeEmbedService {
  private static readonly OEMBED_ENDPOINT =
    'https://www.youtube.com/oembed?format=json&url=';
  private static readonly INNERTUBE_PLAYER_ENDPOINT =
    'https://www.youtube.com/youtubei/v1/player';
  private readonly captionCache = new Map<
    string,
    {expiresAt: number; cues: YouTubeCaptionCue[]}
  >();

  /**
   * Pulls the 11-character video id out of any of the URL shapes YouTube hands
   * out (watch, youtu.be, embed, shorts, live).
   */
  extractVideoId(url: string): string | null {
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      return null;
    }

    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    const isIdLike = (value: string) => /^[A-Za-z0-9_-]{11}$/.test(value);

    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return isIdLike(id) ? id : null;
    }

    if (host !== 'youtube.com' && host !== 'm.youtube.com' &&
        host !== 'youtube-nocookie.com') {
      return null;
    }

    const queryId = parsed.searchParams.get('v');
    if (queryId && isIdLike(queryId)) {
      return queryId;
    }

    const [, prefix, candidate] = parsed.pathname.split('/');
    if (['embed', 'shorts', 'live', 'v'].includes(prefix) &&
        candidate && isIdLike(candidate)) {
      return candidate;
    }

    return null;
  }

  /**
   * Asks YouTube whether the video exists and may be embedded.
   *
   * oEmbed is the check that matches what the player will do: it 404s for
   * missing videos and 401s for private ones and ones whose owner turned
   * embedding off, which is exactly the set that would break playback.
   */
  async check(url: string): Promise<YouTubeEmbedCheck> {
    const videoId = this.extractVideoId(url);
    if (!videoId) {
      return this.failure(YouTubeEmbedFailure.INVALID_URL);
    }

    const target = `${YouTubeEmbedService.OEMBED_ENDPOINT}${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}`;

    let response: Response;
    try {
      response = await fetch(target, {signal: AbortSignal.timeout(8000)});
    } catch {
      return this.failure(YouTubeEmbedFailure.CHECK_FAILED, videoId);
    }

    if (response.status === 404) {
      return this.failure(YouTubeEmbedFailure.NOT_FOUND, videoId);
    }

    // 401 covers both "private" and "embedding disabled"; YouTube does not
    // distinguish them here, so the message names the likelier cause and the
    // reason code stays honest about what was observed.
    if (response.status === 401 || response.status === 403) {
      return this.failure(YouTubeEmbedFailure.EMBEDDING_DISABLED, videoId);
    }

    if (!response.ok) {
      return this.failure(YouTubeEmbedFailure.CHECK_FAILED, videoId);
    }

    let payload: {title?: string};
    try {
      payload = (await response.json()) as {title?: string};
    } catch {
      return this.failure(YouTubeEmbedFailure.CHECK_FAILED, videoId);
    }

    return {embeddable: true, videoId, title: payload?.title};
  }

  /**
   * Fetches and caches parsed subtitle cues for a YouTube video so the player
   * can render captions inside the cropped viewport without exposing YouTube's
   * bottom overlay tiles. Returns `[]` cleanly when unavailable.
   */
  async getCaptions(videoId: string): Promise<YouTubeCaptionCue[]> {
    if (!VIDEO_ID_RE.test(videoId)) return [];

    const now = Date.now();
    const cached = this.captionCache.get(videoId);
    if (cached && cached.expiresAt > now) {
      return cached.cues;
    }

    const cues = await this.fetchCaptionsFromYouTube(videoId);
    // Re-adding moves the video to the end, so the first key is the oldest.
    this.captionCache.delete(videoId);
    if (this.captionCache.size >= CAPTION_CACHE_MAX_VIDEOS) {
      this.captionCache.delete(this.captionCache.keys().next().value);
    }
    this.captionCache.set(videoId, {
      cues,
      expiresAt:
        now + (cues.length > 0 ? CAPTION_CACHE_TTL_MS : CAPTION_EMPTY_TTL_MS),
    });
    return cues;
  }

  private async fetchCaptionsFromYouTube(
    videoId: string,
  ): Promise<YouTubeCaptionCue[]> {
    try {
      const playerRes = await fetch(
        YouTubeEmbedService.INNERTUBE_PLAYER_ENDPOINT,
        {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({
            context: {
              client: {clientName: 'ANDROID', clientVersion: '20.10.38'},
            },
            videoId,
          }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!playerRes.ok) return [];

      const playerData = (await playerRes.json()) as {
        captions?: {
          playerCaptionsTracklistRenderer?: {
            captionTracks?: InnertubeCaptionTrack[];
          };
        };
      };
      const tracks =
        playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks ??
        [];
      const track = pickCaptionTrack(tracks);
      if (!track?.baseUrl) return [];

      const timedTextUrl = new URL(track.baseUrl);
      timedTextUrl.searchParams.set('fmt', 'json3');
      const captionRes = await fetch(timedTextUrl, {
        signal: AbortSignal.timeout(8000),
      });
      if (!captionRes.ok) return [];

      const captionData = (await captionRes.json()) as {
        events?: YouTubeJson3Event[];
      };
      return parseYouTubeJson3Captions(captionData?.events);
    } catch {
      return [];
    }
  }

  private failure(
    reason: YouTubeEmbedFailure,
    videoId?: string,
  ): YouTubeEmbedCheck {
    return {
      embeddable: false,
      reason,
      message: FAILURE_MESSAGES[reason],
      ...(videoId ? {videoId} : {}),
    };
  }
}
