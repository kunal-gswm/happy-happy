import type { AudioCodec, ContentCategory, VideoFormat, VideoResolution } from './types.js';

export interface ParsedMediaFilename {
  title: string;
  year?: number;
  seasonNumber?: number;
  episodeNumber?: number;
  category: ContentCategory;
  resolution?: VideoResolution;
  format: VideoFormat;
  audioCodec?: AudioCodec;
}

const VIDEO_EXTENSIONS: Record<string, VideoFormat> = {
  mp4: 'mp4',
  m4v: 'mp4',
  mkv: 'mkv',
  webm: 'webm',
  mov: 'mov',
  avi: 'other',
  ts: 'other',
  ogv: 'other',
};

export function isSupportedVideoExtension(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return ext in VIDEO_EXTENSIONS;
}

export function detectFormatFromFilename(filename: string): VideoFormat {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS[ext] ?? 'other';
}

export function detectResolutionFromText(text: string): VideoResolution | undefined {
  const lower = text.toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(lower)) return '2160p';
  if (/\b1440p\b/.test(lower)) return '1440p';
  if (/\b1080p\b/.test(lower)) return '1080p';
  if (/\b720p\b/.test(lower)) return '720p';
  if (/\b576p\b/.test(lower)) return '576p';
  if (/\b480p\b/.test(lower)) return '480p';
  return undefined;
}

export function detectAudioFromText(text: string): AudioCodec | undefined {
  const lower = text.toLowerCase();
  if (/\bflac\b/.test(lower)) return 'flac';
  if (/\bdts(?:-hd)?\b/.test(lower)) return 'dts';
  if (/\b(eac3|ddp|e-ac-3)\b/.test(lower)) return 'eac3';
  if (/\b(ac3|dd5\.1)\b/.test(lower)) return 'ac3';
  if (/\baac\b/.test(lower)) return 'aac';
  if (/\bopus\b/.test(lower)) return 'opus';
  return undefined;
}

/**
 * Parses a local media file path into canonical title, year, season/episode, and technical hints.
 * Supports:
 * - Interstellar (2014).mkv
 * - Breaking Bad/Season 01/S01E01.mkv
 * - Breaking.Bad.S01E01.1080p.WEB-DL.mkv
 */
export function parseMediaFilename(filePath: string): ParsedMediaFilename {
  const normalized = filePath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] || '';
  const format = detectFormatFromFilename(fileName);
  const stem = fileName.replace(/\.[^.]+$/, '');

  const resolution = detectResolutionFromText(stem);
  const audioCodec = detectAudioFromText(stem);

  // Check SxxExx or 1x01 pattern
  const seMatch = stem.match(/[sS](\d{1,2})[eE](\d{1,3})/) || stem.match(/\b(\d{1,2})x(\d{2,3})\b/);
  let seasonNumber: number | undefined;
  let episodeNumber: number | undefined;
  let category: ContentCategory = 'movie';

  if (seMatch) {
    seasonNumber = parseInt(seMatch[1], 10);
    episodeNumber = parseInt(seMatch[2], 10);
    category = 'series';
  } else {
    // Check parent folder for Season XX
    for (let i = segments.length - 2; i >= 0; i--) {
      const seasonFolder = segments[i].match(/season[\s._-]*(\d{1,2})/i);
      if (seasonFolder) {
        seasonNumber = parseInt(seasonFolder[1], 10);
        category = 'series';
        const epOnly = stem.match(/(?:^|[\s._-])(?:ep?|episode)?[\s._-]*(\d{1,3})(?:$|[\s._-])/i);
        if (epOnly) {
          episodeNumber = parseInt(epOnly[1], 10);
        }
        break;
      }
    }
  }

  // Extract year (1900-2099)
  const yearMatch = stem.match(/[\[(]?((?:19|20)\d{2})[\])]?/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;

  let rawTitle = stem;
  if (seMatch && seMatch.index !== undefined && seMatch.index > 0) {
    rawTitle = stem.slice(0, seMatch.index);
  } else if (seMatch && seMatch.index === 0 && segments.length >= 2) {
    // File is named S01E01.mkv inside Season 01/Show Name/
    const parent = segments[segments.length - 2];
    if (/^season/i.test(parent) && segments.length >= 3) {
      rawTitle = segments[segments.length - 3];
    } else {
      rawTitle = parent;
    }
  } else if (yearMatch && yearMatch.index !== undefined && yearMatch.index > 0) {
    rawTitle = stem.slice(0, yearMatch.index);
  }

  // Strip bracketed tags like [1080p], (BluRay), etc.
  rawTitle = rawTitle
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\b(2160p|1440p|1080p|720p|576p|480p|4k|uhd|bluray|bdrip|webrip|web-dl|x264|x265|hevc|h264|h265|aac|ac3|eac3|dts|flac)\b/gi, ' ')
    .replace(/[-]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawTitle) {
    rawTitle = stem.replace(/[._]+/g, ' ').trim();
  }

  return {
    title: rawTitle,
    year,
    seasonNumber,
    episodeNumber,
    category,
    resolution,
    format,
    audioCodec,
  };
}
