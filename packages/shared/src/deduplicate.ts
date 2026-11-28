import { normalizeText } from './fuzzySearch.js';
import type { ContentCategory, MediaSummary } from './types.js';

const RELEASE_JUNK_REGEX =
  /\b(2160p|1440p|1080p|720p|576p|480p|4k|uhd|bluray|blu-ray|bdrip|brrip|webrip|web-dl|hdrip|dvdrip|drip|x264|x265|h264|h265|hevc|esubs|hdhub|cima|fan[- ]?dubbed)\b/i;

export function isReleaseStyleTitle(title: string): boolean {
  return RELEASE_JUNK_REGEX.test(title) || /^\[[^\]]+\]/.test(title.trim());
}

function canonicalCategoryGroup(category: ContentCategory): string {
  if (category === 'series' || category === 'miniseries') return 'series';
  if (category === 'anime') return 'anime';
  return 'movie';
}

const PROVIDER_QUALITY_RANK: Record<MediaSummary['providerOrigin'], number> = {
  tmdb: 6,
  imdb: 5,
  tvmaze: 5,
  anilist: 5,
  archive: 3,
  local: 2,
};

function metadataCompletenessScore(item: MediaSummary): number {
  let score = PROVIDER_QUALITY_RANK[item.providerOrigin] ?? 1;
  if (item.artwork.posterOriginal || item.artwork.posterW500) score += 2;
  if (item.overview) score += 1;
  if (item.releaseYear) score += 1;
  if (item.rating) score += 1;
  if (item.externalIds.tmdbId) score += 2;
  if (item.externalIds.imdbId) score += 1;
  return score;
}

export function getCanonicalKeys(item: MediaSummary): string[] {
  const keys: string[] = [];
  const group = canonicalCategoryGroup(item.category);

  if (item.externalIds.tmdbId) {
    keys.push(`tmdb:${group}:${item.externalIds.tmdbId}`);
  }
  if (item.externalIds.imdbId) {
    keys.push(`imdb:${item.externalIds.imdbId.toLowerCase()}`);
  }
  if (item.externalIds.tvmazeId) {
    keys.push(`tvmaze:${item.externalIds.tvmazeId}`);
  }
  if (item.externalIds.anilistId) {
    keys.push(`anilist:${item.externalIds.anilistId}`);
  }
  if (item.externalIds.archiveId) {
    keys.push(`archive:${item.externalIds.archiveId}`);
  }

  const normTitle = normalizeText(item.title);
  if (normTitle) {
    // Only merge by title+year+group when year is known, or when both have no year
    const yearKey = item.releaseYear ? String(item.releaseYear) : 'noyear';
    keys.push(`title:${normTitle}::${yearKey}::${group}`);
  }

  return keys;
}

/**
 * Deduplicates MediaSummary items across metadata providers and local sources without
 * merging distinct releases with different years or media types.
 */
export function deduplicateMediaResults(items: MediaSummary[]): MediaSummary[] {
  const keyToIndex = new Map<string, number>();
  const output: MediaSummary[] = [];

  for (const item of items) {
    const keys = getCanonicalKeys(item);
    let existingIdx: number | undefined;
    for (const k of keys) {
      const found = keyToIndex.get(k);
      if (found !== undefined) {
        existingIdx = found;
        break;
      }
    }

    if (existingIdx === undefined) {
      const idx = output.length;
      const entry: MediaSummary = {
        ...item,
        canonicalId: keys[0] || item.id,
        sourceProviders: item.sourceProviders ?? [item.providerOrigin],
      };
      output.push(entry);
      for (const k of keys) {
        keyToIndex.set(k, idx);
      }
      continue;
    }

    const existing = output[existingIdx];
    const preferNew = metadataCompletenessScore(item) > metadataCompletenessScore(existing);
    const primary = preferNew ? item : existing;
    const secondary = preferNew ? existing : item;

    const mergedProviders = Array.from(
      new Set([
        ...(existing.sourceProviders ?? [existing.providerOrigin]),
        ...(item.sourceProviders ?? [item.providerOrigin]),
      ])
    );

    const mergedPlayable = Boolean(existing.hasPlayableSource || item.hasPlayableSource);
    const mergedStatus =
      existing.availabilityStatus === 'local' || item.availabilityStatus === 'local'
        ? 'local'
        : existing.availabilityStatus === 'jellyfin' || item.availabilityStatus === 'jellyfin'
          ? 'jellyfin'
          : existing.availabilityStatus === 'public_domain' ||
              item.availabilityStatus === 'public_domain'
            ? 'public_domain'
            : mergedPlayable
              ? 'playable'
              : 'unavailable';

    const merged: MediaSummary = {
      ...primary,
      canonicalId: primary.canonicalId || keys[0] || primary.id,
      externalIds: {
        ...secondary.externalIds,
        ...primary.externalIds,
      },
      artwork: {
        posterOriginal: primary.artwork.posterOriginal || secondary.artwork.posterOriginal,
        posterW500: primary.artwork.posterW500 || secondary.artwork.posterW500,
        posterW342: primary.artwork.posterW342 || secondary.artwork.posterW342,
        posterCached: primary.artwork.posterCached || secondary.artwork.posterCached,
        backdropOriginal: primary.artwork.backdropOriginal || secondary.artwork.backdropOriginal,
        backdropW1280: primary.artwork.backdropW1280 || secondary.artwork.backdropW1280,
        logoUrl: primary.artwork.logoUrl || secondary.artwork.logoUrl,
      },
      overview: primary.overview || secondary.overview,
      rating: primary.rating ?? secondary.rating,
      genres: primary.genres.length > 0 ? primary.genres : secondary.genres,
      sourceProviders: mergedProviders,
      hasPlayableSource: mergedPlayable,
      availabilityStatus: mergedStatus,
      maxResolution: primary.maxResolution || secondary.maxResolution,
      inWatchlist: existing.inWatchlist || item.inWatchlist,
    };

    output[existingIdx] = merged;
    for (const k of getCanonicalKeys(merged)) {
      keyToIndex.set(k, existingIdx);
    }
  }

  return output;
}
