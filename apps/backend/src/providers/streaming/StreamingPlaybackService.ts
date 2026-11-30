import { Readable } from 'node:stream';
import type { SubtitleTrack, VideoFormat, VideoResolution } from '@happy-happy/shared';
import { AddonValidationService } from '../addons/AddonValidationService.js';
import type { StreamingSessionManager } from './StreamingSessionManager.js';
import type { StreamingSubtitleService } from './StreamingSubtitleService.js';
import type { PublicStreamingSession, StreamingPlaybackMode } from './StreamingTypes.js';

export class StreamingPlaybackService {
  private readonly validator = new AddonValidationService();

  constructor(
    private readonly sessionManager: StreamingSessionManager,
    private readonly subtitleService: StreamingSubtitleService
  ) {}

  classifyPlaybackMode(format: VideoFormat, streamUrl: string): StreamingPlaybackMode {
    if (format === 'mp4' || format === 'webm' || format === 'hls' || streamUrl.startsWith('/api/')) {
      return 'native';
    }
    return 'embed';
  }

  async createPlaybackSession(input: {
    mediaId: string;
    episodeId?: string;
    title: string;
    providerId: string;
    providerName: string;
    variantId: string;
    format: VideoFormat;
    resolution: VideoResolution;
    streamUrl: string;
    playbackHeaders?: Record<string, string>;
    trustedLocal?: boolean;
    subtitles?: SubtitleTrack[];
    modeOverride?: StreamingPlaybackMode;
  }): Promise<PublicStreamingSession> {
    const isRelativeApi = input.streamUrl.startsWith('/api/');
    if (!isRelativeApi) {
      await this.validator.validateEndpointUrl(input.streamUrl, Boolean(input.trustedLocal));
    }

    const mode = input.modeOverride ?? this.classifyPlaybackMode(input.format, input.streamUrl);
    const subtitles = this.subtitleService.normalizeTracks(input.subtitles ?? []);

    const session = this.sessionManager.createSession({
      mediaId: input.mediaId,
      episodeId: input.episodeId,
      title: input.title,
      providerId: input.providerId,
      providerName: input.providerName,
      variantId: input.variantId,
      format: input.format,
      resolution: input.resolution,
      mode,
      upstreamUrl: input.streamUrl,
      playbackHeaders: input.playbackHeaders,
      trustedLocal: Boolean(input.trustedLocal),
      subtitles,
    });

    return this.sessionManager.toPublicSession(session);
  }

  async proxySessionStream(
    sessionId: string,
    overrideUrl?: string,
    rangeHeader?: string
  ): Promise<{
    status: number;
    contentType: string;
    headers: Record<string, string>;
    body: Readable | Buffer | string;
  }> {
    const session = this.sessionManager.getSession(sessionId);
    if (!session) {
      throw new Error('Playback session not found or expired');
    }
    if (session.mode !== 'native') {
      throw new Error('Embed sessions cannot be proxied as native media streams');
    }

    const targetRaw = overrideUrl || session.upstreamUrl;
    let currentUrl = await this.validator.validateEndpointUrl(targetRaw, session.trustedLocal);
    let upstream: Response | null = null;

    for (let hop = 0; hop <= 3; hop++) {
      const reqHeaders: Record<string, string> = {
        'User-Agent': 'HappyHappy-Streaming/1.0',
        ...(session.playbackHeaders || {}),
      };
      if (rangeHeader) {
        reqHeaders.Range = rangeHeader;
      }

      const controller = new AbortController();
      const connectTimer = setTimeout(() => controller.abort(new Error('Upstream connection timed out')), 15000);
      let res: Response;
      try {
        res = await fetch(currentUrl.toString(), {
          headers: reqHeaders,
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(connectTimer);
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === 3) {
          throw new Error('Invalid or excessive upstream redirects');
        }
        currentUrl = await this.validator.validateEndpointUrl(
          new URL(loc, currentUrl).toString(),
          session.trustedLocal
        );
        continue;
      }
      upstream = res;
      break;
    }

    if (!upstream || (!upstream.ok && upstream.status !== 206)) {
      throw new Error(`Upstream media returned HTTP ${upstream?.status ?? 502}`);
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const isHlsManifest =
      currentUrl.pathname.toLowerCase().endsWith('.m3u8') ||
      contentType.toLowerCase().includes('mpegurl');

    if (isHlsManifest) {
      const text = await upstream.text();
      const baseProxy = `/api/streaming/sessions/${encodeURIComponent(session.id)}/stream`;
      const rewritten = text
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
              try {
                const abs = new URL(uri, currentUrl).toString();
                return `URI="${baseProxy}?url=${encodeURIComponent(abs)}"`;
              } catch {
                return `URI="${uri}"`;
              }
            });
          }
          try {
            const abs = new URL(trimmed, currentUrl).toString();
            return `${baseProxy}?url=${encodeURIComponent(abs)}`;
          } catch {
            return line;
          }
        })
        .join('\n');

      return {
        status: 200,
        contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
        headers: { 'Cache-Control': 'no-store' },
        body: rewritten,
      };
    }

    const outHeaders: Record<string, string> = { 'Cache-Control': 'no-store' };
    for (const h of ['content-range', 'accept-ranges', 'content-length']) {
      const val = upstream.headers.get(h);
      if (val) outHeaders[h] = val;
    }

    if (upstream.body) {
      return {
        status: upstream.status,
        contentType,
        headers: outHeaders,
        body: Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]),
      };
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    return {
      status: upstream.status,
      contentType,
      headers: outHeaders,
      body: buf,
    };
  }
}
