/*
 * Adapted from truelockmc/streambert (v2.7.0) — src/ipc/subtitles.js
 * Copyright (C) truelockmc
 * Licensed under GNU General Public License v3.0 (GPL-3.0).
 *
 * Modifications for Happy Happy:
 * - Ported to TypeScript for Fastify backend service use.
 * - Normalized results into Happy Happy SubtitleTrack DTOs.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import type { SubtitleTrack } from '@happy-happy/shared';

const ZIP_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'ass', 'ssa']);

export interface StreambertSubtitleCandidate {
  id: string;
  fileName: string;
  language: string;
  release: string;
  provider: 'wyzie' | 'subdl';
  downloadUrl: string;
  isZip: boolean;
}

export function extractFirstSubtitleFromZip(buf: Buffer): { data: Buffer; name: string } | null {
  let offset = 0;
  while (offset < buf.length - 30) {
    if (
      buf[offset] === 0x50 &&
      buf[offset + 1] === 0x4b &&
      buf[offset + 2] === 0x03 &&
      buf[offset + 3] === 0x04
    ) {
      const compression = buf.readUInt16LE(offset + 8);
      const compressedSize = buf.readUInt32LE(offset + 18);
      const fileNameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const rawFileName = buf.subarray(offset + 30, offset + 30 + fileNameLen).toString('utf8');
      const dataOffset = offset + 30 + fileNameLen + extraLen;
      const fileName = path.basename(rawFileName);
      const ext = fileName.toLowerCase().split('.').pop() || '';

      if (SUBTITLE_EXTS.has(ext) && compressedSize > 0 && dataOffset + compressedSize <= buf.length) {
        const compressedData = buf.subarray(dataOffset, dataOffset + compressedSize);
        if (compression === 0) {
          if (compressedData.length <= ZIP_MAX_OUTPUT_BYTES) {
            return { data: compressedData, name: fileName };
          }
        } else if (compression === 8) {
          try {
            const data = zlib.inflateRawSync(compressedData, {
              maxOutputLength: ZIP_MAX_OUTPUT_BYTES,
            });
            return { data, name: fileName };
          } catch {
            // Skip corrupt/oversized entry
          }
        }
      }
      offset = dataOffset + Math.max(1, compressedSize);
    } else {
      offset += 1;
    }
  }
  return null;
}

export function extractSubtitleLang(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const param of ['lang', 'language', 'locale', 'sub', 'l']) {
      const v = u.searchParams.get(param);
      if (v && v.length >= 2 && v.length <= 20) return v.toLowerCase();
    }
    const filename = u.pathname.split('/').filter(Boolean).pop() || '';
    const fileMatch = filename.match(/[._-]([a-z]{2,3})[._-]?(vtt|srt|ass)?$/i);
    if (fileMatch) return fileMatch[1]!.toLowerCase();
  } catch {
    // ignore
  }
  return 'unknown';
}

export class StreambertSubtitleService {
  async searchSubtitles(params: {
    tmdbId?: number | string;
    imdbId?: string;
    mediaType: 'movie' | 'tv';
    season?: number;
    episode?: number;
    language?: string;
    wyzieApiKey?: string;
    subdlApiKey?: string;
  }): Promise<{
    candidates: StreambertSubtitleCandidate[];
    tracks: SubtitleTrack[];
    errors: string[];
  }> {
    const candidates: StreambertSubtitleCandidate[] = [];
    const errors: string[] = [];
    const lookupId = params.tmdbId ? String(params.tmdbId) : params.imdbId || '';

    if (lookupId) {
      try {
        const qs = new URLSearchParams({ id: lookupId, format: 'srt' });
        if (params.language) qs.set('language', params.language);
        if (params.mediaType === 'tv' && params.season != null) qs.set('season', String(params.season));
        if (params.mediaType === 'tv' && params.episode != null) qs.set('episode', String(params.episode));
        if (params.wyzieApiKey) qs.set('key', params.wyzieApiKey);

        const baseUrl = params.wyzieApiKey ? 'https://sub.wyzie.io/search' : 'https://subs.wyzie.ru/search';
        const res = await fetch(`${baseUrl}?${qs}`, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const items = (await res.json()) as Array<{
            id?: string;
            url?: string;
            language?: string;
            display?: string;
            release?: string;
          }>;
          if (Array.isArray(items)) {
            for (const item of items.slice(0, 15)) {
              if (!item.url) continue;
              const lang = (item.language || extractSubtitleLang(item.url)).toLowerCase();
              candidates.push({
                id: `wyzie:${item.id || crypto.createHash('md5').update(item.url).digest('hex').slice(0, 8)}`,
                fileName: item.display || item.release || `Subtitles (${lang})`,
                language: lang,
                release: item.release || item.display || '',
                provider: 'wyzie',
                downloadUrl: item.url,
                isZip: false,
              });
            }
          }
        } else {
          errors.push(`Wyzie returned HTTP ${res.status}`);
        }
      } catch (err) {
        errors.push(`Wyzie error: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    if (params.subdlApiKey && params.tmdbId) {
      try {
        const qs = new URLSearchParams({
          api_key: params.subdlApiKey,
          tmdb_id: String(params.tmdbId),
          type: params.mediaType,
          subs_per_page: '20',
        });
        if (params.mediaType === 'tv' && params.season != null) qs.set('season_number', String(params.season));
        if (params.mediaType === 'tv' && params.episode != null) qs.set('episode_number', String(params.episode));
        if (params.language) qs.set('languages', params.language.split('-')[0]!.toUpperCase());

        const res = await fetch(`https://api.subdl.com/api/v1/subtitles?${qs}`, {
          headers: { 'User-Agent': 'HappyHappy-Streambert/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            status?: boolean;
            subtitles?: Array<{ sd_id?: number; url?: string; name?: string; release_name?: string; lang?: string }>;
          };
          for (const s of (data.subtitles || []).slice(0, 15)) {
            if (!s.url) continue;
            const fullUrl = s.url.startsWith('http') ? s.url : `https://dl.subdl.com${s.url}`;
            candidates.push({
              id: `subdl:${s.sd_id || crypto.createHash('md5').update(fullUrl).digest('hex').slice(0, 8)}`,
              fileName: s.name || s.release_name || 'SubDL Subtitle',
              language: (s.lang || 'en').toLowerCase(),
              release: s.release_name || s.name || '',
              provider: 'subdl',
              downloadUrl: fullUrl,
              isZip: true,
            });
          }
        } else {
          errors.push(`SubDL returned HTTP ${res.status}`);
        }
      } catch (err) {
        errors.push(`SubDL error: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    const tracks: SubtitleTrack[] = candidates
      .filter((c) => !c.isZip)
      .map((c) => ({
        id: c.id,
        language: c.language,
        label: `${c.fileName} (${c.provider})`,
        format: 'vtt',
        url: `/api/subtitles/proxy?url=${encodeURIComponent(c.downloadUrl)}`,
      }));

    return { candidates, tracks, errors };
  }
}
