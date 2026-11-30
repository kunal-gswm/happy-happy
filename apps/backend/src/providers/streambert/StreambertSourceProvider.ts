/*
 * Adapted from truelockmc/streambert (v2.7.0) — src/utils/api.js (PLAYER_SOURCES pattern)
 * Copyright (C) truelockmc
 * Licensed under GNU General Public License v3.0 (GPL-3.0).
 *
 * Modifications for Happy Happy:
 * - Ported to TypeScript implementing Happy Happy's MediaProviderAdapter.
 * - Preserves Streambert parameter semantics (idType, movieOnly, extraParams, langParam)
 *   and server-side playbackHeaders without bundling unauthorized embed domains.
 * - Probes expanded endpoints to verify real playable media or JSON stream manifests,
 *   and honestly rejects HTML embed pages (text/html) instead of faking playable video.
 */
import crypto from 'node:crypto';
import type {
  PlayableSource,
  ProviderDiagnostic,
  QualityVariant,
  SubtitleTrack,
  VideoFormat,
  VideoResolution,
} from '@happy-happy/shared';
import type { MediaProviderAdapter, MediaSourceQuery } from '../../services/ProviderRegistry.js';
import { AddonValidationService } from '../addons/AddonValidationService.js';

export type StreambertIdType = 'imdb' | 'tmdb' | 'kinopoisk' | 'anilist';

export interface StreambertSourceTemplate {
  id: string;
  name: string;
  enabled: boolean;
  trustedLocal: boolean;
  idType: StreambertIdType;
  movieOnly?: boolean;
  movieUrlTemplate: string;
  tvUrlTemplate: string;
  langParam?: string;
  defaultLang?: string;
  extraParams?: Record<string, string>;
  playbackHeaders?: Record<string, string>;
}

const VALID_RESOLUTIONS = new Set<VideoResolution>([
  '2160p',
  '1440p',
  '1080p',
  '720p',
  '576p',
  '480p',
  'original',
]);

function normalizeResolution(raw: unknown): VideoResolution {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().toLowerCase();
    if (cleaned === '4k') return '2160p';
    if (VALID_RESOLUTIONS.has(cleaned as VideoResolution)) return cleaned as VideoResolution;
  }
  return 'original';
}

function detectFormatFromContentType(contentType: string, urlStr: string, fallback: VideoFormat): VideoFormat {
  const ct = contentType.toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('m3u8')) return 'hls';
  if (ct.includes('video/mp4')) return 'mp4';
  if (ct.includes('video/webm')) return 'webm';
  if (ct.includes('video/x-matroska')) return 'mkv';
  if (ct.includes('dash+xml')) return 'dash';
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) return 'other';
  if (urlStr.toLowerCase().includes('.m3u8')) return 'hls';
  if (urlStr.toLowerCase().includes('.mp4')) return 'mp4';
  if (urlStr.toLowerCase().includes('.webm')) return 'webm';
  return fallback;
}

export class StreambertTemplateAdapter implements MediaProviderAdapter {
  readonly type: PlayableSource['providerType'] = 'custom';
  priority = 78;
  private readonly validator = new AddonValidationService();

  constructor(private readonly tpl: StreambertSourceTemplate) {}

  get id(): string {
    return this.tpl.id;
  }

  get name(): string {
    return `Streambert: ${this.tpl.name}`;
  }

  get enabled(): boolean {
    return this.tpl.enabled;
  }

  set enabled(v: boolean) {
    this.tpl.enabled = v;
  }

  get trustedLocal(): boolean {
    return Boolean(this.tpl.trustedLocal);
  }

  getPlaybackHeaders(): Record<string, string> | undefined {
    return this.tpl.playbackHeaders;
  }

  private extractLookupId(query: MediaSourceQuery): string | null {
    if (this.tpl.idType === 'imdb') {
      if (query.imdbId) return query.imdbId;
      if (query.mediaId.startsWith('imdb:')) return query.mediaId.slice('imdb:'.length);
      return null;
    }
    if (this.tpl.idType === 'tmdb') {
      if (query.mediaId.startsWith('tmdb:')) {
        return query.mediaId.split(':').pop() || null;
      }
      return null;
    }
    if (this.tpl.idType === 'kinopoisk' && query.mediaId.startsWith('kinopoisk:')) {
      return query.mediaId.split(':').pop() || null;
    }
    if (this.tpl.idType === 'anilist' && query.mediaId.startsWith('anilist:')) {
      return query.mediaId.split(':').pop() || null;
    }
    return null;
  }

  private buildTargetUrl(lookupId: string, query: MediaSourceQuery, isTv: boolean): string {
    const rawTemplate = isTv ? this.tpl.tvUrlTemplate : this.tpl.movieUrlTemplate;
    let builtUrl = rawTemplate
      .replace(/\{id\}/g, encodeURIComponent(lookupId))
      .replace(/\{season\}/g, String(query.seasonNumber ?? 1))
      .replace(/\{episode\}/g, String(query.episodeNumber ?? 1));

    const urlObj = new URL(builtUrl);
    if (this.tpl.extraParams) {
      for (const [k, v] of Object.entries(this.tpl.extraParams)) {
        if (v !== undefined && v !== null) {
          urlObj.searchParams.set(k, String(v));
        }
      }
    }
    if (this.tpl.langParam && this.tpl.defaultLang) {
      urlObj.searchParams.set(this.tpl.langParam, this.tpl.defaultLang);
    }
    return urlObj.toString();
  }

  private async fetchSafeWithRedirects(
    initialUrl: string,
    method: 'HEAD' | 'GET',
    headers?: Record<string, string>
  ): Promise<{ response: Response; finalUrl: URL }> {
    let currentUrl = await this.validator.validateEndpointUrl(initialUrl, this.tpl.trustedLocal);
    for (let hop = 0; hop <= 3; hop++) {
      const res = await fetch(currentUrl.toString(), {
        method,
        headers: {
          'User-Agent': 'HappyHappy-Streambert/1.0',
          ...(headers || {}),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === 3) {
          throw new Error('Excessive or invalid redirects from Streambert provider');
        }
        currentUrl = await this.validator.validateEndpointUrl(
          new URL(loc, currentUrl).toString(),
          this.tpl.trustedLocal
        );
        continue;
      }
      return { response: res, finalUrl: currentUrl };
    }
    throw new Error('Redirect limit exceeded');
  }

  async resolveSources(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }> {
    const start = Date.now();
    if (!this.enabled) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: false,
          status: 'disabled',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: 'Provider is disabled',
          latencyMs: Date.now() - start,
        },
      };
    }

    const isTv = query.seasonNumber !== undefined && query.episodeNumber !== undefined;
    if (isTv && (this.tpl.movieOnly || !this.tpl.tvUrlTemplate.trim())) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: true,
          status: 'no_match',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: 'Movie-only provider does not support TV episodes',
          latencyMs: Date.now() - start,
        },
      };
    }

    const lookupId = this.extractLookupId(query);
    if (!lookupId) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: true,
          status: 'no_match',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: `No ${this.tpl.idType.toUpperCase()} identifier available for ${query.title}`,
          latencyMs: Date.now() - start,
        },
      };
    }

    try {
      const builtUrl = this.buildTargetUrl(lookupId, query, isTv);
      // Probe with GET directly for JSON-like or unknown URLs, or HEAD first for obvious media files
      const guessedFmt = this.validator.detectFormatFromUrl(builtUrl);
      const useHeadFirst = guessedFmt === 'mp4' || guessedFmt === 'webm' || guessedFmt === 'hls';

      let { response, finalUrl } = await this.fetchSafeWithRedirects(
        builtUrl,
        useHeadFirst ? 'HEAD' : 'GET',
        this.tpl.playbackHeaders
      );

      if (useHeadFirst && (response.status === 405 || response.status === 501)) {
        const retried = await this.fetchSafeWithRedirects(builtUrl, 'GET', {
          ...(this.tpl.playbackHeaders || {}),
          Range: 'bytes=0-0',
        });
        response = retried.response;
        finalUrl = retried.finalUrl;
      }

      if (!response.ok && response.status !== 206) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            enabled: true,
            status: response.status === 404 ? 'no_match' : 'error',
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: `Provider returned HTTP ${response.status}`,
            latencyMs: Date.now() - start,
          },
        };
      }

      const contentType = response.headers.get('content-type') || '';

      // Case 1: HTML embed page -> report honestly as unsupported embed (not playable video)
      if (contentType.toLowerCase().includes('text/html') || contentType.toLowerCase().includes('application/xhtml+xml')) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            enabled: true,
            status: 'rejected',
            resourceFormat: 'other',
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: 'Provider returned an HTML embed page (text/html) rather than a direct playable media stream',
            latencyMs: Date.now() - start,
          },
        };
      }

      // Case 2: JSON stream manifest response
      if (contentType.toLowerCase().includes('application/json')) {
        const payload = (await response.json()) as {
          streamUrl?: string;
          url?: string;
          format?: string;
          quality?: string;
          resolution?: string;
          label?: string;
          sources?: Array<{ url?: string; streamUrl?: string; format?: string; quality?: string; resolution?: string; label?: string }>;
          streams?: Array<{ url?: string; streamUrl?: string; format?: string; quality?: string; resolution?: string; label?: string }>;
          subtitles?: Array<{ id?: string; url?: string; language?: string; lang?: string; label?: string; format?: string }>;
        };

        const rawItems = payload.sources || payload.streams || (payload.streamUrl || payload.url ? [payload] : []);
        const variants: QualityVariant[] = [];
        for (const item of rawItems) {
          const itemUrl = item.streamUrl || item.url;
          if (!itemUrl) continue;
          const safeItemUrl = await this.validator.validateEndpointUrl(
            new URL(itemUrl, finalUrl).toString(),
            this.tpl.trustedLocal
          );
          const itemFmt = (item.format as VideoFormat | undefined) || this.validator.detectFormatFromUrl(safeItemUrl.toString());
          const itemRes = normalizeResolution(item.resolution || item.quality);
          variants.push({
            id: `sb-var-${crypto.createHash('md5').update(safeItemUrl.toString()).digest('hex').slice(0, 8)}`,
            label: item.label || `${itemRes === 'original' ? 'Auto' : itemRes} • ${itemFmt.toUpperCase()}`,
            resolution: itemRes,
            format: itemFmt,
            streamUrl: safeItemUrl.toString(),
            downloadUrl: itemFmt === 'mp4' || itemFmt === 'webm' ? safeItemUrl.toString() : undefined,
            isDownloadable: itemFmt === 'mp4' || itemFmt === 'webm',
            supportsRange: itemFmt === 'mp4' || itemFmt === 'webm',
            requiresTranscode: false,
          });
        }

        if (variants.length === 0) {
          return {
            sources: [],
            diagnostic: {
              providerId: this.id,
              providerName: this.name,
              enabled: true,
              status: 'no_match',
              available: false,
              lastValidation: new Date().toISOString(),
              failureReason: 'JSON response contained no playable stream URLs',
              latencyMs: Date.now() - start,
            },
          };
        }

        const subtitles: SubtitleTrack[] = [];
        for (const sub of payload.subtitles || []) {
          if (!sub.url) continue;
          try {
            const safeSubUrl = await this.validator.validateEndpointUrl(
              new URL(sub.url, finalUrl).toString(),
              this.tpl.trustedLocal
            );
            subtitles.push({
              id: sub.id || `sb-sub-${subtitles.length + 1}`,
              language: sub.language || sub.lang || 'en',
              label: sub.label || (sub.language || sub.lang || 'Subtitle').toUpperCase(),
              format: sub.format === 'vtt' || sub.format === 'ass' ? sub.format : 'srt',
              url: safeSubUrl.toString(),
            });
          } catch {
            // Skip invalid subtitle URL
          }
        }

        const source: PlayableSource = {
          id: `sb-${crypto.createHash('md5').update(finalUrl.toString()).digest('hex').slice(0, 10)}`,
          providerId: this.id,
          providerName: this.name,
          providerType: 'custom',
          title: query.title,
          matchedTitle: query.title,
          matchConfidence: 0.95,
          licenseType: 'authorized',
          variants,
          subtitles,
          audioTracks: [],
          lastValidatedAt: new Date().toISOString(),
          available: true,
          isVlcCompatible: variants[0]!.format !== 'other',
        };

        return {
          sources: [source],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            enabled: true,
            status: 'available',
            resourceFormat: variants[0]!.format,
            resolution: variants[0]!.resolution,
            available: true,
            lastValidation: new Date().toISOString(),
            latencyMs: Date.now() - start,
          },
        };
      }

      // Case 3: Direct verified stream (MP4, WebM, HLS, etc.)
      const fmt = detectFormatFromContentType(contentType, finalUrl.toString(), guessedFmt);
      if (fmt === 'other') {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            enabled: true,
            status: 'rejected',
            resourceFormat: 'other',
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: `Unsupported media content-type: ${contentType || 'unknown'}`,
            latencyMs: Date.now() - start,
          },
        };
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      const source: PlayableSource = {
        id: `sb-${crypto.createHash('md5').update(finalUrl.toString()).digest('hex').slice(0, 10)}`,
        providerId: this.id,
        providerName: this.name,
        providerType: 'custom',
        title: query.title,
        matchedTitle: query.title,
        matchConfidence: 0.9,
        licenseType: 'authorized',
        variants: [
          {
            id: `sb-var-${crypto.createHash('md5').update(finalUrl.toString()).digest('hex').slice(0, 8)}`,
            label: `${fmt.toUpperCase()} Stream`,
            resolution: 'original',
            format: fmt,
            streamUrl: finalUrl.toString(),
            downloadUrl: fmt === 'mp4' || fmt === 'webm' ? finalUrl.toString() : undefined,
            fileSizeBytes: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : undefined,
            isDownloadable: fmt === 'mp4' || fmt === 'webm',
            supportsRange: fmt === 'mp4' || fmt === 'webm',
            requiresTranscode: false,
          },
        ],
        subtitles: [],
        audioTracks: [],
        lastValidatedAt: new Date().toISOString(),
        available: true,
        isVlcCompatible: true,
      };

      return {
        sources: [source],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: true,
          status: 'available',
          resourceFormat: fmt,
          resolution: 'original',
          available: true,
          lastValidation: new Date().toISOString(),
          latencyMs: Date.now() - start,
        },
      };
    } catch (err) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: true,
          status: 'error',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: err instanceof Error ? err.message : 'Streambert provider probe failed',
          latencyMs: Date.now() - start,
        },
      };
    }
  }
}
