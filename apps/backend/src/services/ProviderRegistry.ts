import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { mediaFiles, mediaProviders } from '@happy-happy/db';
import {
  computeFuzzyScore,
  type AudioCodec,
  type ContentCategory,
  type MediaDetail,
  type PlayableSource,
  type ProviderDiagnostic,
  type QualityVariant,
  type SubtitleTrack,
  type VideoFormat,
  type VideoResolution,
} from '@happy-happy/shared';
import type { AppConfig } from '../config.js';
import { signMediaToken } from '../security/signedUrl.js';
import {
  evaluateArchiveCandidate,
  evaluateTitleSimilarity,
  extractYearFromTitle,
} from '../providers/archive/ArchiveMatcher.js';

export interface MediaSourceQuery {
  mediaId: string;
  title: string;
  originalTitle?: string;
  alternateTitles?: string[];
  year?: number;
  category?: ContentCategory;
  genres?: string[];
  directors?: string[];
  runtimeMinutes?: number;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  archiveId?: string;
  imdbId?: string;
  userId?: string;
}

export interface MediaProviderAdapter {
  id: string;
  name: string;
  type: PlayableSource['providerType'];
  enabled: boolean;
  priority: number;
  timeoutMs?: number;
  healthCheck?: () => Promise<{ healthy: boolean; message?: string }>;
  resolveSources(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }>;
}

function heightToResolution(height?: number): VideoResolution {
  if (!height) return 'original';
  if (height >= 2100) return '2160p';
  if (height >= 1400) return '1440p';
  if (height >= 1000) return '1080p';
  if (height >= 700) return '720p';
  if (height >= 550) return '576p';
  return '480p';
}

function mapArchiveFormat(formatStr: string, fileName: string): VideoFormat {
  const lower = `${formatStr} ${fileName}`.toLowerCase();
  if (lower.includes('mp4') || lower.includes('mpeg4') || lower.includes('h.264')) return 'mp4';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('matroska') || lower.endsWith('.mkv')) return 'mkv';
  if (lower.includes('quicktime') || lower.endsWith('.mov')) return 'mov';
  return 'other';
}

export class LocalMediaProvider implements MediaProviderAdapter {
  id = 'provider:local';
  name = 'Local Media Library';
  type: PlayableSource['providerType'] = 'local';
  enabled = true;
  priority = 100;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig
  ) {}

  async resolveSources(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }> {
    const start = Date.now();
    const allFiles = await this.db.select().from(mediaFiles);

    const matched = allFiles.filter((f) => {
      if (f.matchedMediaId && f.matchedMediaId === query.mediaId) return true;
      if (query.mediaId === `local:${f.id}`) return true;

      const score = computeFuzzyScore(query.title, f.parsedTitle);
      if (score < 0.78) return false;
      if (query.year && f.parsedYear && Math.abs(query.year - f.parsedYear) > 1) return false;
      if (query.seasonNumber !== undefined && f.seasonNumber !== query.seasonNumber) return false;
      if (query.episodeNumber !== undefined && f.episodeNumber !== query.episodeNumber) return false;
      return true;
    });

    if (matched.length === 0) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: 'No matching file in local library',
          latencyMs: Date.now() - start,
        },
      };
    }

    const sources: PlayableSource[] = matched.map((f) => {
      const token = signMediaToken(
        { fileId: f.id, exp: Date.now() + 6 * 3600 * 1000 },
        this.config.signedUrlSecret
      );
      const streamUrl = `/api/playback/local/${encodeURIComponent(f.id)}?token=${encodeURIComponent(token)}`;
      const res = (f.resolution as VideoResolution) || 'original';
      const fmt = (f.format as VideoFormat) || 'other';
      const isHtml5 = fmt === 'mp4' || fmt === 'webm';

      const probe = (f.probeJson || {}) as {
        bitrateKbps?: number;
        hdrFormat?: QualityVariant['hdrFormat'];
      };

      const variant: QualityVariant = {
        id: `local-var-${f.id}`,
        label: `${res.toUpperCase()} (${fmt.toUpperCase()})${probe.hdrFormat && probe.hdrFormat !== 'SDR' ? ` • ${probe.hdrFormat}` : ''}`,
        resolution: res,
        format: fmt,
        bitrateKbps: probe.bitrateKbps,
        videoCodec: f.videoCodec ?? undefined,
        audioCodec: (f.audioCodec as AudioCodec) ?? undefined,
        hdrFormat: probe.hdrFormat,
        fileSizeBytes: f.fileSizeBytes,
        streamUrl,
        downloadUrl: streamUrl,
        isDownloadable: false,
        supportsRange: true,
        requiresTranscode: !isHtml5,
      };

      return {
        id: `source:local:${f.id}`,
        providerId: this.id,
        providerName: this.name,
        providerType: 'local',
        title: f.fileName,
        matchedTitle: f.parsedTitle,
        matchConfidence: 0.98,
        licenseType: 'user_owned',
        variants: [variant],
        subtitles: [],
        audioTracks: f.audioCodec
          ? [{ index: 0, codec: f.audioCodec, title: 'Primary Audio' }]
          : [],
        lastValidatedAt: new Date().toISOString(),
        available: true,
        isVlcCompatible: true,
        localFilePath: f.filePath,
      };
    });

    const first = matched[0];
    return {
      sources,
      diagnostic: {
        providerId: this.id,
        providerName: this.name,
        resourceFormat: first.format,
        resolution: first.resolution ?? 'original',
        codec: first.videoCodec ?? undefined,
        available: true,
        lastValidation: new Date().toISOString(),
        latencyMs: Date.now() - start,
      },
    };
  }
}

export class InternetArchiveProvider implements MediaProviderAdapter {
  id = 'provider:archive';
  name = 'Internet Archive (Public Domain)';
  type: PlayableSource['providerType'] = 'archive';
  enabled = true;
  priority = 80;

  async resolveSources(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }> {
    const start = Date.now();
    try {
      let archiveId = query.archiveId;
      if (!archiveId && query.mediaId.startsWith('archive:')) {
        archiveId = query.mediaId.slice('archive:'.length);
      }
      const isExplicitArchiveId = Boolean(archiveId);

      // Do not match TV episodes or anime against Archive feature_films by title alone
      const isEpisodic =
        query.seasonNumber !== undefined ||
        query.episodeNumber !== undefined ||
        query.mediaId.startsWith('tvmaze:') ||
        query.mediaId.startsWith('anilist:') ||
        query.mediaId.startsWith('tmdb:tv:');

      type ArchiveMetaPayload = {
        metadata?: {
          title?: string;
          year?: string;
          licenseurl?: string;
          mediatype?: string;
          subject?: string | string[];
          description?: string;
        };
        files?: Array<{
          name: string;
          format?: string;
          size?: string;
          height?: string;
          width?: string;
          length?: string;
        }>;
      };

      let prefetchedMeta: ArchiveMetaPayload | null = null;
      let matchConfidence = 0.95;
      let matchedYear: number | undefined;
      let identityReason = 'Verified archive match';
      let rejectedReasons: string[] = [];
      let lastRejectedStatus: 'REJECTED' | 'POSSIBLE_MATCH' = 'REJECTED';

      if (!archiveId && (!isEpisodic || Boolean(query.episodeTitle))) {
        const cleanTitle = query.title.replace(/"/g, '');
        const cleanEpTitle = query.episodeTitle?.replace(/"/g, '');
        const searchQ =
          isEpisodic && cleanEpTitle
            ? `title:("${cleanTitle}" AND "${cleanEpTitle}") AND mediatype:(movies) AND format:(MPEG4 OR h.264)`
            : `title:("${cleanTitle}") AND mediatype:(movies) AND format:(MPEG4 OR h.264)`;
        const searchUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(searchQ)}&fl[]=identifier&fl[]=title&fl[]=year&sort[]=downloads+desc&rows=15&output=json`;
        const searchRes = await fetch(searchUrl, { signal: AbortSignal.timeout(10000) });
        if (searchRes.ok) {
          const json = (await searchRes.json()) as {
            response?: { docs?: Array<{ identifier: string; title?: string; year?: string }> };
          };
          const docs = json.response?.docs || [];
          const expectedMatchTitle =
            isEpisodic && query.episodeTitle ? `${query.title} - ${query.episodeTitle}` : query.title;
          for (const d of docs) {
            const candidateTitle = String(d.title || '');
            const titleEval = evaluateTitleSimilarity(expectedMatchTitle, candidateTitle);
            const origEval = query.originalTitle
              ? evaluateTitleSimilarity(query.originalTitle, candidateTitle)
              : null;
            const bestTitleEval =
              origEval && origEval.score > titleEval.score ? origEval : titleEval;

            if (bestTitleEval.outcome === 'REJECT') {
              rejectedReasons.push(bestTitleEval.reason);
              lastRejectedStatus = 'REJECTED';
              continue;
            }
            const rawDocYear = Array.isArray(d.year) ? d.year[0] : d.year;
            const docYearMatch = rawDocYear ? String(rawDocYear).match(/\b(18\d{2}|19\d{2}|20\d{2})\b/) : null;
            const docYear = docYearMatch ? Number(docYearMatch[1]) : extractYearFromTitle(candidateTitle);
            const validQueryYear =
              query.year && Number.isFinite(query.year) && query.year >= 1888 && query.year <= 2035
                ? query.year
                : undefined;
            if (validQueryYear && docYear && Math.abs(validQueryYear - docYear) > 2) {
              rejectedReasons.push(`Archive candidate year ${docYear} does not match requested year ${validQueryYear}`);
              lastRejectedStatus = 'REJECTED';
              continue;
            }

            // Fetch full metadata to validate runtime and subjects
            const candMetaRes = await fetch(
              `https://archive.org/metadata/${encodeURIComponent(d.identifier)}`,
              { signal: AbortSignal.timeout(7000) }
            );
            if (!candMetaRes.ok) continue;
            const candMeta = (await candMetaRes.json()) as ArchiveMetaPayload;
            const durations = (candMeta.files || [])
              .filter((f) => mapArchiveFormat(f.format || '', f.name) !== 'other')
              .map((f) => (f.length ? parseFloat(f.length) : 0))
              .filter((n) => Number.isFinite(n) && n > 0);
            const maxDurationSec = durations.length > 0 ? Math.max(...durations) : undefined;
            const rawSubj = candMeta.metadata?.subject;
            const subjects = Array.isArray(rawSubj)
              ? rawSubj
              : typeof rawSubj === 'string'
                ? rawSubj.split(/[;,]/).map((s) => s.trim())
                : [];
            const rawMetaYear = Array.isArray(candMeta.metadata?.year)
              ? candMeta.metadata?.year[0]
              : candMeta.metadata?.year;
            const metaYearMatch = rawMetaYear
              ? String(rawMetaYear).match(/\b(18\d{2}|19\d{2}|20\d{2})\b/)
              : null;
            const metaYear = metaYearMatch ? Number(metaYearMatch[1]) : docYear;

            const decision = evaluateArchiveCandidate(
              {
                title: expectedMatchTitle,
                originalTitle: query.originalTitle,
                alternateTitles: query.alternateTitles,
                year: query.year,
                category: query.category,
                genres: query.genres,
                directors: query.directors,
                expectedRuntimeMinutes: query.runtimeMinutes,
                seasonNumber: isEpisodic && query.episodeTitle ? undefined : query.seasonNumber,
                episodeNumber: isEpisodic && query.episodeTitle ? undefined : query.episodeNumber,
              },
              {
                identifier: d.identifier,
                title: candMeta.metadata?.title || candidateTitle,
                year: Number.isFinite(metaYear) ? metaYear : extractYearFromTitle(candMeta.metadata?.title || candidateTitle),
                durationSeconds: maxDurationSec,
                mediatype: candMeta.metadata?.mediatype,
                subjects,
              }
            );

            if (decision.outcome === 'ACCEPT' && decision.identityStatus === 'VERIFIED_MATCH') {
              archiveId = d.identifier;
              prefetchedMeta = candMeta;
              matchConfidence = decision.confidence;
              matchedYear = decision.matchedYear;
              identityReason = decision.reason;
              break;
            } else {
              lastRejectedStatus = decision.identityStatus === 'POSSIBLE_MATCH' ? 'POSSIBLE_MATCH' : 'REJECTED';
              rejectedReasons.push(`${decision.identityStatus}: ${decision.reason}`);
            }
          }
        }
      }

      if (!archiveId) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            enabled: this.enabled,
            status: rejectedReasons.length > 0 && lastRejectedStatus === 'REJECTED' ? 'rejected' : 'no_match',
            identityStatus: rejectedReasons.length > 0 ? lastRejectedStatus : undefined,
            sourceDiscovered: rejectedReasons.length > 0,
            mediaIdentityVerified: false,
            playbackFormatSupported: false,
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason:
              rejectedReasons.length > 0
                ? `No verified Internet Archive match (${rejectedReasons[0]})`
                : 'Title not available in Internet Archive public-domain catalog',
            latencyMs: Date.now() - start,
          },
        };
      }

      let meta: ArchiveMetaPayload;
      if (prefetchedMeta) {
        meta = prefetchedMeta;
      } else {
        const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(archiveId)}`, {
          signal: AbortSignal.timeout(7000),
        });
        if (!metaRes.ok) {
          throw new Error(`Archive metadata returned HTTP ${metaRes.status}`);
        }
        meta = (await metaRes.json()) as ArchiveMetaPayload;
      }
      void isExplicitArchiveId;
      void matchConfidence;

      const files = meta.files || [];
      const variants: QualityVariant[] = [];
      const subtitles: SubtitleTrack[] = [];

      for (const f of files) {
        const lowerName = f.name.toLowerCase();
        if (lowerName.endsWith('.srt') || lowerName.endsWith('.vtt')) {
          const subUrl = `https://archive.org/download/${encodeURIComponent(archiveId)}/${f.name.split('/').map(encodeURIComponent).join('/')}`;
          subtitles.push({
            id: `sub-${crypto.createHash('md5').update(f.name).digest('hex').slice(0, 8)}`,
            language: 'en',
            label: f.name,
            format: lowerName.endsWith('.vtt') ? 'vtt' : 'srt',
            url: `/api/subtitles/proxy?url=${encodeURIComponent(subUrl)}`,
          });
          continue;
        }

        const fmt = mapArchiveFormat(f.format || '', f.name);
        if (fmt === 'other') continue;

        const height = f.height ? parseInt(f.height, 10) : undefined;
        const width = f.width ? parseInt(f.width, 10) : undefined;
        const resolution = heightToResolution(height);
        const sizeBytes = f.size ? parseInt(f.size, 10) : undefined;
        const durationSec = f.length ? parseFloat(f.length) : undefined;
        const bitrateKbps =
          sizeBytes && durationSec && durationSec > 0
            ? Math.round((sizeBytes * 8) / durationSec / 1000)
            : undefined;

        const fileUrl = `https://archive.org/download/${encodeURIComponent(archiveId)}/${f.name.split('/').map(encodeURIComponent).join('/')}`;

        variants.push({
          id: `arch-var-${crypto.createHash('md5').update(f.name).digest('hex').slice(0, 10)}`,
          label: `${resolution === 'original' ? 'Original' : resolution} • ${fmt.toUpperCase()}`,
          resolution,
          width,
          height,
          bitrateKbps,
          format: fmt,
          videoCodec: fmt === 'mp4' ? 'h264' : fmt === 'webm' ? 'vp8/vp9' : undefined,
          audioCodec: fmt === 'mp4' ? 'aac' : 'opus',
          fileSizeBytes: sizeBytes,
          streamUrl: fileUrl,
          downloadUrl: fileUrl,
          isDownloadable: true,
          supportsRange: true,
          requiresTranscode: fmt === 'mkv',
        });
      }

      if (variants.length === 0) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: 'No browser/VLC playable video files found in archive item',
            latencyMs: Date.now() - start,
          },
        };
      }

      // Sort highest resolution first, mp4 preferred
      const resRank: Record<VideoResolution, number> = {
        '2160p': 6,
        '1440p': 5,
        '1080p': 4,
        '720p': 3,
        '576p': 2,
        '480p': 1,
        original: 3,
      };
      variants.sort((a, b) => {
        const diff = (resRank[b.resolution] || 0) - (resRank[a.resolution] || 0);
        if (diff !== 0) return diff;
        return a.format === 'mp4' ? -1 : 1;
      });

      const primary = variants[0];
      // Validate primary stream URL is actually reachable (not dark/401/403/404)
      try {
        const headRes = await fetch(primary.streamUrl, {
          method: 'HEAD',
          redirect: 'follow',
          signal: AbortSignal.timeout(5000),
        });
        if (!headRes.ok && headRes.status !== 206) {
          return {
            sources: [],
            diagnostic: {
              providerId: this.id,
              providerName: this.name,
              resourceFormat: primary.format,
              resolution: primary.resolution,
              available: false,
              lastValidation: new Date().toISOString(),
              failureReason: `Stream URL returned HTTP ${headRes.status}`,
              latencyMs: Date.now() - start,
            },
          };
        }
      } catch (err) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: err instanceof Error ? err.message : 'Stream URL validation timed out',
            latencyMs: Date.now() - start,
          },
        };
      }

      const rawSourceYear = Array.isArray(meta.metadata?.year)
        ? meta.metadata?.year[0]
        : meta.metadata?.year;
      const parsedSourceYearMatch = rawSourceYear
        ? String(rawSourceYear).match(/\b(18\d{2}|19\d{2}|20\d{2})\b/)
        : null;
      const finalMatchedYear =
        matchedYear ??
        (parsedSourceYearMatch ? Number(parsedSourceYearMatch[1]) : undefined) ??
        extractYearFromTitle(meta.metadata?.title || '');

      const source: PlayableSource = {
        id: `source:archive:${archiveId}`,
        providerId: this.id,
        providerName: this.name,
        providerType: 'archive',
        title: meta.metadata?.title || query.title,
        matchedTitle: meta.metadata?.title || query.title,
        matchedYear: finalMatchedYear,
        matchConfidence: matchConfidence,
        identityStatus: 'VERIFIED_MATCH',
        identityReason,
        sourceDiscovered: true,
        mediaIdentityVerified: true,
        playbackFormatSupported: true,
        licenseType: 'public_domain',
        variants,
        subtitles,
        audioTracks: [{ index: 0, language: 'en', codec: primary.audioCodec || 'aac', title: 'Original' }],
        lastValidatedAt: new Date().toISOString(),
        available: true,
        isVlcCompatible: true,
      };

      return {
        sources: [source],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          identityStatus: 'VERIFIED_MATCH',
          matchedTitle: source.matchedTitle,
          matchedYear: finalMatchedYear,
          sourceDiscovered: true,
          mediaIdentityVerified: true,
          playbackFormatSupported: true,
          resourceFormat: primary.format,
          resolution: primary.resolution,
          bitrateKbps: primary.bitrateKbps,
          codec: primary.videoCodec,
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
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: err instanceof Error ? err.message : 'Archive lookup failed',
          latencyMs: Date.now() - start,
        },
      };
    }
  }
}

export class JellyfinProvider implements MediaProviderAdapter {
  id = 'provider:jellyfin';
  name = 'Jellyfin Media Server';
  type: PlayableSource['providerType'] = 'jellyfin';
  enabled: boolean;
  priority = 90;

  constructor(private readonly config: AppConfig) {
    this.enabled = Boolean(config.jellyfinUrl && config.jellyfinApiKey);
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
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: 'Jellyfin server URL or API key not configured',
          latencyMs: Date.now() - start,
        },
      };
    }

    try {
      const base = this.config.jellyfinUrl.replace(/\/$/, '');
      const url = `${base}/Items?SearchTerm=${encodeURIComponent(query.title)}&Recursive=true&IncludeItemTypes=Movie,Episode&Fields=MediaSources`;
      const res = await fetch(url, {
        headers: { 'X-Emby-Token': this.config.jellyfinApiKey },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`Jellyfin HTTP ${res.status}`);
      const data = (await res.json()) as {
        Items?: Array<{
          Id: string;
          Name: string;
          ProductionYear?: number;
          MediaSources?: Array<{ Id: string; Container?: string; Bitrate?: number }>;
        }>;
      };
      const items = (data.Items || []).filter(
        (item) => computeFuzzyScore(query.title, item.Name) >= 0.85
      );
      if (items.length === 0) {
        return {
          sources: [],
          diagnostic: {
            providerId: this.id,
            providerName: this.name,
            available: false,
            lastValidation: new Date().toISOString(),
            failureReason: 'No matching item on Jellyfin server',
            latencyMs: Date.now() - start,
          },
        };
      }

      const item = items[0];
      const streamUrl = `${base}/Videos/${item.Id}/stream?static=true&api_key=${encodeURIComponent(this.config.jellyfinApiKey)}`;
      const source: PlayableSource = {
        id: `source:jellyfin:${item.Id}`,
        providerId: this.id,
        providerName: this.name,
        providerType: 'jellyfin',
        title: item.Name,
        matchedTitle: item.Name,
        matchConfidence: 0.92,
        licenseType: 'user_owned',
        variants: [
          {
            id: `jf-var-${item.Id}`,
            label: 'Original (Jellyfin Direct)',
            resolution: 'original',
            format: (item.MediaSources?.[0]?.Container as VideoFormat) || 'mp4',
            bitrateKbps: item.MediaSources?.[0]?.Bitrate
              ? Math.round(item.MediaSources[0].Bitrate / 1000)
              : undefined,
            streamUrl,
            downloadUrl: streamUrl,
            isDownloadable: true,
            supportsRange: true,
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
          resourceFormat: source.variants[0].format,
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
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: err instanceof Error ? err.message : 'Jellyfin connection failed',
          latencyMs: Date.now() - start,
        },
      };
    }
  }
}

export class ProviderRegistry {
  private readonly providers = new Map<string, MediaProviderAdapter>();

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig
  ) {
    this.register(new LocalMediaProvider(db, config));
    this.register(new InternetArchiveProvider());
    this.register(new JellyfinProvider(config));
  }

  register(provider: MediaProviderAdapter): void {
    this.providers.set(provider.id, provider);
  }

  unregister(id: string): void {
    this.providers.delete(id);
  }

  async syncWithDatabase(): Promise<void> {
    for (const p of this.providers.values()) {
      await this.db
        .insert(mediaProviders)
        .values({
          id: p.id,
          name: p.name,
          type: p.type,
          enabled: p.enabled,
          priority: p.priority,
        })
        .onConflictDoNothing();
    }

    const dbRows = await this.db.select().from(mediaProviders);
    for (const row of dbRows) {
      const adapter = this.providers.get(row.id);
      if (adapter) {
        adapter.enabled = row.enabled;
        adapter.priority = row.priority;
      }
    }
  }

  listProviders(): Array<{
    id: string;
    name: string;
    type: string;
    enabled: boolean;
    priority: number;
  }> {
    return Array.from(this.providers.values())
      .sort((a, b) => b.priority - a.priority)
      .map((p) => ({
        id: p.id,
        name: p.name,
        type: p.type,
        enabled: p.enabled,
        priority: p.priority,
      }));
  }

  async setProviderEnabled(id: string, enabled: boolean): Promise<void> {
    const adapter = this.providers.get(id);
    if (adapter) adapter.enabled = enabled;
    await this.db.update(mediaProviders).set({ enabled }).where(eq(mediaProviders.id, id));
  }

  getEnabledProviders(): MediaProviderAdapter[] {
    return Array.from(this.providers.values())
      .filter((p) => p.enabled)
      .sort((a, b) => b.priority - a.priority);
  }
}

export function buildSourceQueryFromDetail(
  detail: MediaDetail,
  seasonNumber?: number,
  episodeNumber?: number
): MediaSourceQuery {
  const ep =
    seasonNumber !== undefined && episodeNumber !== undefined
      ? detail.seasons
          ?.find((s) => s.seasonNumber === seasonNumber)
          ?.episodes.find((e) => e.episodeNumber === episodeNumber)
      : undefined;
  return {
    mediaId: detail.id,
    title: detail.title,
    originalTitle: detail.originalTitle,
    year: detail.releaseYear,
    category: detail.category,
    genres: detail.genres,
    directors: detail.directors.map((d) => d.name),
    runtimeMinutes: ep?.runtimeMinutes ?? detail.runtimeMinutes,
    seasonNumber,
    episodeNumber,
    episodeTitle: ep?.title,
    archiveId: detail.externalIds.archiveId,
    imdbId: detail.externalIds.imdbId,
  };
}
