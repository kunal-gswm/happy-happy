import crypto from 'node:crypto';
import type { Database } from '@happy-happy/db';
import { mediaFiles } from '@happy-happy/db';
import {
  computeFuzzyScore,
  deduplicateMediaResults,
  normalizeText,
  type MediaSummary,
  type SearchFilters,
} from '@happy-happy/shared';
import { MetadataService, type ProviderTiming } from './MetadataService.js';
import { evaluateTitleSimilarity } from '../providers/archive/ArchiveMatcher.js';

export interface SearchTelemetry {
  requestId: string;
  query: string;
  category: string;
  providersContacted: string[];
  providerTimings: ProviderTiming[];
  providerFailures: Array<{ provider: string; error: string }>;
  rawCount: number;
  dedupedCount: number;
  resultCount: number;
  cacheStatus: 'hit' | 'miss' | 'coalesced';
  totalDurationMs: number;
  timestamp: string;
}

function computeSearchRank(query: string, item: MediaSummary): number {
  const nq = normalizeText(query);
  const nt = normalizeText(item.title);
  const no = item.originalTitle ? normalizeText(item.originalTitle) : '';

  let relevance = 0;
  if (nt === nq) relevance = 100;
  else if (no && no === nq) relevance = 95;
  else if (nt.startsWith(`${nq} `) || nt.startsWith(nq)) relevance = 85;
  else relevance = computeFuzzyScore(query, item.title) * 75;

  let quality = 0;
  if (item.artwork.posterOriginal || item.artwork.posterW500) quality += 6;
  if (item.releaseYear) quality += 3;
  if (item.rating) quality += 2;
  if (item.providerOrigin === 'tmdb') quality += 5;
  else if (
    item.providerOrigin === 'imdb' ||
    item.providerOrigin === 'tvmaze' ||
    item.providerOrigin === 'anilist'
  )
    quality += 4;
  else if (item.providerOrigin === 'local') quality += 3;

  return relevance + quality;
}

export class SearchService {
  private readonly recentTelemetry: SearchTelemetry[] = [];

  constructor(
    private readonly db: Database,
    private readonly metadataService: MetadataService
  ) {}

  getRecentMetrics(): SearchTelemetry[] {
    return [...this.recentTelemetry];
  }

  async search(
    filters: SearchFilters,
    requestId: string = crypto.randomUUID()
  ): Promise<{
    items: MediaSummary[];
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
    telemetry: SearchTelemetry;
  }> {
    const startMs = Date.now();
    const query = filters.query?.trim() || '';
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(50, Math.max(1, filters.limit ?? 24));

    const [batch, localRows] = await Promise.all([
      query
        ? this.metadataService.searchAllWithTelemetry(query, filters.category)
        : Promise.resolve({ items: [], providerTimings: [], cacheStatus: 'hit' as const }),
      this.db.select().from(mediaFiles),
    ]);

    const localSummaries: MediaSummary[] = localRows
      .filter((f) => !query || computeFuzzyScore(query, f.parsedTitle) >= 0.6)
      .map((f) => ({
        id: `local:${f.id}`,
        title: f.parsedTitle,
        category: (f.category as MediaSummary['category']) || 'movie',
        releaseYear: f.parsedYear ?? undefined,
        genres: ['Local Library'],
        externalIds: {},
        artwork: {
          posterOriginal: f.posterUrl ?? undefined,
          posterW500: f.posterUrl ?? undefined,
        },
        providerOrigin: 'local',
        hasPlayableSource: true,
        availabilityStatus: 'local',
        maxResolution: (f.resolution as MediaSummary['maxResolution']) ?? undefined,
      }));

    const preDedupCount = localSummaries.length + batch.items.length;
    let combined = deduplicateMediaResults([...localSummaries, ...batch.items]);
    const dedupedCount = Math.max(0, preDedupCount - combined.length);

    if (query) {
      combined = combined.filter((item) => {
        if (item.providerOrigin === 'archive' && !(item.sourceProviders || []).some((p) => p !== 'archive')) {
          if (evaluateTitleSimilarity(query, item.title).outcome === 'REJECT') {
            return false;
          }
        }
        return computeSearchRank(query, item) >= 48;
      });
    }

    if (filters.category && filters.category !== 'all') {
      combined = combined.filter((i) => i.category === filters.category);
    }
    if (filters.genre) {
      const gLower = filters.genre.toLowerCase();
      combined = combined.filter((i) => i.genres.some((g) => g.toLowerCase().includes(gLower)));
    }
    if (filters.yearFrom) {
      combined = combined.filter((i) => !i.releaseYear || i.releaseYear >= filters.yearFrom!);
    }
    if (filters.yearTo) {
      combined = combined.filter((i) => !i.releaseYear || i.releaseYear <= filters.yearTo!);
    }
    if (filters.language) {
      const lang = filters.language.toLowerCase();
      combined = combined.filter(
        (i) => !i.originalLanguage || i.originalLanguage.toLowerCase().startsWith(lang)
      );
    }
    if (filters.resolution) {
      combined = combined.filter((i) => i.maxResolution === filters.resolution);
    }

    if (filters.sortBy === 'rating') {
      combined.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    } else if (filters.sortBy === 'releaseDate') {
      combined.sort((a, b) => (b.releaseYear ?? 0) - (a.releaseYear ?? 0));
    } else if (filters.sortBy === 'title') {
      combined.sort((a, b) => a.title.localeCompare(b.title));
    } else if (query) {
      combined.sort((a, b) => computeSearchRank(query, b) - computeSearchRank(query, a));
    }

    const total = combined.length;
    const start = (page - 1) * limit;
    const telemetry: SearchTelemetry = {
      requestId,
      query,
      category: filters.category || 'all',
      providersContacted: ['local-db', ...batch.providerTimings.map((t) => t.provider)],
      providerTimings: batch.providerTimings,
      providerFailures: batch.providerTimings
        .filter((t) => t.error)
        .map((t) => ({ provider: t.provider, error: t.error! })),
      rawCount: preDedupCount,
      dedupedCount,
      resultCount: total,
      cacheStatus: batch.cacheStatus,
      totalDurationMs: Date.now() - startMs,
      timestamp: new Date().toISOString(),
    };

    if (query) {
      this.recentTelemetry.unshift(telemetry);
      if (this.recentTelemetry.length > 50) {
        this.recentTelemetry.pop();
      }
    }

    return {
      items: combined.slice(start, start + limit),
      total,
      page,
      limit,
      hasMore: start + limit < total,
      telemetry,
    };
  }
}
