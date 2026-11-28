import crypto from 'node:crypto';
import type {
  PlayableSource,
  QualityVariant,
  SubtitleTrack,
} from '@happy-happy/shared';
import type { AddonStreamItem, AddonSubtitleItem, ConfiguredAddon } from './AddonTypes.js';
import { AddonValidationService } from './AddonValidationService.js';

interface CacheEntry {
  sources: PlayableSource[];
  expiresAt: number;
}

const STREAM_CACHE_TTL_MS = 2 * 60 * 1000;

export class AddonStreamService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly validator: AddonValidationService) {}

  clearCache(): void {
    this.cache.clear();
  }

  async resolveStreams(
    addon: ConfiguredAddon,
    mediaType: 'movie' | 'series',
    externalId: string,
    matchedTitle: string,
    authHeaders?: Record<string, string>
  ): Promise<PlayableSource[]> {
    const cacheKey = `${addon.id}:${mediaType}:${externalId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.sources;
    }

    const streamUrl = `${addon.baseUrl}/stream/${encodeURIComponent(mediaType)}/${encodeURIComponent(externalId)}.json`;
    const data = await this.validator.fetchJsonSafe<{ streams?: AddonStreamItem[] }>(streamUrl, {
      trustedLocal: addon.trustedLocal,
      timeoutMs: 6000,
      headers: authHeaders,
    });

    const rawStreams = Array.isArray(data.streams) ? data.streams : [];
    const seenUrls = new Set<string>();
    const variants: QualityVariant[] = [];
    const subtitles: SubtitleTrack[] = [];
    const seenSubs = new Set<string>();

    for (const s of rawStreams) {
      if (!s.url || typeof s.url !== 'string') continue;

      let validatedUrl: URL;
      try {
        validatedUrl = await this.validator.validateEndpointUrl(s.url, addon.trustedLocal);
      } catch {
        continue;
      }

      const normalizedUrl = validatedUrl.toString();
      if (seenUrls.has(normalizedUrl)) continue;
      seenUrls.add(normalizedUrl);

      const labelText = [s.name, s.title, s.description].filter(Boolean).join(' • ') || 'Stream';
      const format = this.validator.detectFormatFromUrl(normalizedUrl);
      const resolution = this.validator.extractResolutionFromLabel(labelText);
      const isBrowserNative =
        format === 'mp4' ||
        format === 'webm' ||
        format === 'hls' ||
        format === 'dash' ||
        (format === 'other' && !s.behaviorHints?.notWebReady);

      variants.push({
        id: `addon-var-${crypto.createHash('md5').update(normalizedUrl).digest('hex').slice(0, 10)}`,
        label: s.title || s.name || `${resolution} (${format.toUpperCase()})`,
        resolution,
        format,
        streamUrl: normalizedUrl,
        downloadUrl: normalizedUrl,
        isDownloadable: format === 'mp4' || format === 'webm' || format === 'mkv',
        supportsRange: true,
        requiresTranscode: !isBrowserNative,
      });

      for (const sub of s.subtitles || []) {
        if (!sub.url || seenSubs.has(sub.url)) continue;
        try {
          await this.validator.validateEndpointUrl(sub.url, addon.trustedLocal);
          seenSubs.add(sub.url);
          subtitles.push({
            id: `addon-sub-${crypto.createHash('md5').update(sub.url).digest('hex').slice(0, 8)}`,
            language: sub.lang || 'en',
            label: sub.lang ? `Addon (${sub.lang})` : 'Addon Subtitle',
            format: sub.url.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt',
            url: `/api/subtitles/proxy?url=${encodeURIComponent(sub.url)}`,
          });
        } catch {
          // Skip invalid subtitle URL
        }
      }
    }

    // Also query /subtitles/{type}/{id}.json if addon supports subtitles resource
    const supportsSubsResource = addon.manifest.resources.some((r) =>
      typeof r === 'string' ? r === 'subtitles' : r.name === 'subtitles'
    );
    if (supportsSubsResource) {
      try {
        const subEndpoint = `${addon.baseUrl}/subtitles/${encodeURIComponent(mediaType)}/${encodeURIComponent(externalId)}.json`;
        const subData = await this.validator.fetchJsonSafe<{ subtitles?: AddonSubtitleItem[] }>(
          subEndpoint,
          { trustedLocal: addon.trustedLocal, timeoutMs: 3000, headers: authHeaders }
        );
        for (const sub of subData.subtitles || []) {
          if (!sub.url || seenSubs.has(sub.url)) continue;
          try {
            await this.validator.validateEndpointUrl(sub.url, addon.trustedLocal);
            seenSubs.add(sub.url);
            subtitles.push({
              id: `addon-sub-${crypto.createHash('md5').update(sub.url).digest('hex').slice(0, 8)}`,
              language: sub.lang || 'en',
              label: sub.lang ? `${addon.name} (${sub.lang})` : addon.name,
              format: sub.url.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt',
              url: `/api/subtitles/proxy?url=${encodeURIComponent(sub.url)}`,
            });
          } catch {
            // ignore
          }
        }
      } catch {
        // Subtitle resource failure is non-fatal
      }
    }

    if (variants.length === 0) {
      this.cache.set(cacheKey, { sources: [], expiresAt: Date.now() + 30_000 });
      return [];
    }

    const source: PlayableSource = {
      id: `source:addon:${addon.id}:${externalId}`,
      providerId: addon.id,
      providerName: addon.name,
      providerType: 'custom',
      title: matchedTitle,
      matchedTitle,
      matchConfidence: 0.9,
      licenseType: 'authorized',
      variants,
      subtitles,
      audioTracks: [],
      lastValidatedAt: new Date().toISOString(),
      available: true,
      isVlcCompatible: true,
    };

    this.cache.set(cacheKey, {
      sources: [source],
      expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
    });
    return [source];
  }
}
