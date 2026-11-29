import crypto from 'node:crypto';
import type { SubtitleTrack, VideoFormat, VideoResolution } from '@happy-happy/shared';
import type {
  PublicStreamingSession,
  StreamingPlaybackMode,
  StreamingPlaybackSession,
} from './StreamingTypes.js';

const DEFAULT_SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

export class StreamingSessionManager {
  private readonly sessions = new Map<string, StreamingPlaybackSession>();

  createSession(input: {
    mediaId: string;
    episodeId?: string;
    title: string;
    providerId: string;
    providerName: string;
    variantId: string;
    format: VideoFormat;
    resolution: VideoResolution;
    mode: StreamingPlaybackMode;
    upstreamUrl: string;
    playbackHeaders?: Record<string, string>;
    trustedLocal?: boolean;
    subtitles?: SubtitleTrack[];
    ttlMs?: number;
  }): StreamingPlaybackSession {
    this.purgeExpired();
    const id = `sess_${crypto.randomBytes(12).toString('hex')}`;
    const now = Date.now();
    const session: StreamingPlaybackSession = {
      id,
      mediaId: input.mediaId,
      episodeId: input.episodeId,
      title: input.title,
      providerId: input.providerId,
      providerName: input.providerName,
      variantId: input.variantId,
      format: input.format,
      resolution: input.resolution,
      mode: input.mode,
      upstreamUrl: input.upstreamUrl,
      playbackHeaders: input.playbackHeaders,
      trustedLocal: Boolean(input.trustedLocal),
      subtitles: input.subtitles ?? [],
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (input.ttlMs ?? DEFAULT_SESSION_TTL_MS)).toISOString(),
    };
    this.sessions.set(id, session);
    return session;
  }

  getSession(id: string): StreamingPlaybackSession | null {
    const s = this.sessions.get(id);
    if (!s) return null;
    if (s.endedAt || Date.now() >= new Date(s.expiresAt).getTime()) {
      this.sessions.delete(id);
      return null;
    }
    return s;
  }

  endSession(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.endedAt = new Date().toISOString();
    this.sessions.delete(id);
    return true;
  }

  purgeExpired(): number {
    const now = Date.now();
    let removed = 0;
    for (const [id, s] of this.sessions.entries()) {
      if (s.endedAt || now >= new Date(s.expiresAt).getTime()) {
        this.sessions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  getActiveCount(): number {
    this.purgeExpired();
    return this.sessions.size;
  }

  toPublicSession(s: StreamingPlaybackSession): PublicStreamingSession {
    const playbackUrl =
      s.mode === 'native' && !s.upstreamUrl.startsWith('/api/')
        ? `/api/streaming/sessions/${encodeURIComponent(s.id)}/stream`
        : s.upstreamUrl;

    return {
      id: s.id,
      mediaId: s.mediaId,
      episodeId: s.episodeId,
      title: s.title,
      providerId: s.providerId,
      providerName: s.providerName,
      mode: s.mode,
      playbackUrl,
      format: s.format,
      resolution: s.resolution,
      subtitles: s.subtitles,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
    };
  }
}
