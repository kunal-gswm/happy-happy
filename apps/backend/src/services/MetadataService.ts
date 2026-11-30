import {
  deduplicateMediaResults,
  isReleaseStyleTitle,
  type ContentCategory,
  type EpisodeDetail,
  type MediaDetail,
  type MediaSummary,
  type PersonSummary,
  type SeasonDetail,
} from '@happy-happy/shared';
import type { AppConfig } from '../config.js';
import { evaluateTitleSimilarity } from '../providers/archive/ArchiveMatcher.js';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface ProviderTiming {
  provider: string;
  durationMs: number;
  count: number;
  error?: string;
}

export interface SearchBatchResult {
  items: MediaSummary[];
  providerTimings: ProviderTiming[];
  cacheStatus: 'hit' | 'miss' | 'coalesced';
}

const CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'HAPPY-HAPPY-MediaPlatform/1.0',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export class MetadataService {
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inFlightSearches = new Map<string, Promise<SearchBatchResult>>();

  constructor(private readonly config: AppConfig) {}

  invalidateCache(prefix?: string): number {
    if (!prefix) {
      const size = this.cache.size;
      this.cache.clear();
      return size;
    }
    let removed = 0;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
        removed++;
      }
    }
    return removed;
  }

  private getCached<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  private setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): T {
    this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  }

  hasTmdbKey(): boolean {
    return Boolean(this.config.tmdbApiKey?.trim());
  }

  async getHomeFeeds(): Promise<{
    featured: MediaSummary[];
    trendingMovies: MediaSummary[];
    popularSeries: MediaSummary[];
    trendingAnime: MediaSummary[];
    publicDomainClassics: MediaSummary[];
    topRated: MediaSummary[];
    genreCollections: Array<{ genre: string; items: MediaSummary[] }>;
  }> {
    const cached = this.getCached<Awaited<ReturnType<MetadataService['getHomeFeeds']>>>('home_feeds');
    if (cached) return cached;

    const [tmdbMovies, cinemetaMovies, tvmazeShows, anilistAnime, archiveClassics] =
      await Promise.allSettled([
        this.hasTmdbKey() ? this.fetchTmdbTrending('movie') : Promise.resolve([]),
        !this.hasTmdbKey() ? this.fetchCinemetaTrendingMovies(24) : Promise.resolve([]),
        this.fetchTvmazePopular(),
        this.fetchAniListTrending(16),
        this.fetchArchivePublicDomainMovies(12),
      ]);

    const tmdbList = tmdbMovies.status === 'fulfilled' ? tmdbMovies.value : [];
    const cinemetaList = cinemetaMovies.status === 'fulfilled' ? cinemetaMovies.value : [];
    const movies = tmdbList.length > 0 ? tmdbList : cinemetaList;
    const series = tvmazeShows.status === 'fulfilled' ? tvmazeShows.value : [];
    const anime = anilistAnime.status === 'fulfilled' ? anilistAnime.value : [];
    const classics = archiveClassics.status === 'fulfilled' ? archiveClassics.value : [];

    const combined = deduplicateMediaResults([...movies, ...series, ...anime, ...classics]);
    const topRated = [...combined]
      .filter((i) => typeof i.rating === 'number' && i.rating > 0)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
      .slice(0, 14);

    // Build genre collections from combined catalog
    const targetGenres = [
      'Drama',
      'Action',
      'Comedy',
      'Crime',
      'Science-Fiction',
      'Sci-Fi',
      'Thriller',
      'Adventure',
      'Fantasy',
    ];
    const genreMap = new Map<string, MediaSummary[]>();
    for (const item of combined) {
      for (const g of item.genres) {
        const matched = targetGenres.find((tg) => tg.toLowerCase() === g.toLowerCase());
        if (!matched) continue;
        const label = matched === 'Science-Fiction' ? 'Sci-Fi' : matched;
        const list = genreMap.get(label) || [];
        if (!list.some((x) => x.id === item.id)) {
          list.push(item);
          genreMap.set(label, list);
        }
      }
    }
    const genreCollections = Array.from(genreMap.entries())
      .filter(([, list]) => list.length >= 4)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 5)
      .map(([genre, items]) => ({ genre, items: items.slice(0, 14) }));

    const featured = [
      ...(movies.slice(0, 2)),
      ...(series.slice(0, 2)),
      ...(anime.slice(0, 2)),
      ...(classics.slice(0, 2)),
    ].slice(0, 6);

    return this.setCached('home_feeds', {
      featured,
      trendingMovies: movies,
      popularSeries: series,
      trendingAnime: anime,
      publicDomainClassics: classics,
      topRated,
      genreCollections,
    });
  }

  async searchAll(query: string, category?: ContentCategory | 'all'): Promise<MediaSummary[]> {
    const batch = await this.searchAllWithTelemetry(query, category);
    return batch.items;
  }

  async searchAllWithTelemetry(
    query: string,
    category?: ContentCategory | 'all'
  ): Promise<SearchBatchResult> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { items: [], providerTimings: [], cacheStatus: 'hit' };
    }
    const cacheKey = `search:${category || 'all'}:${trimmed.toLowerCase()}`;
    const cached = this.getCached<SearchBatchResult>(cacheKey);
    if (cached) {
      return { ...cached, cacheStatus: 'hit' };
    }

    const existingFlight = this.inFlightSearches.get(cacheKey);
    if (existingFlight) {
      const res = await existingFlight;
      return { ...res, cacheStatus: 'coalesced' };
    }

    const run = async (): Promise<SearchBatchResult> => {
      const tasks: Array<{ name: string; run: Promise<MediaSummary[]> }> = [];

      if (!category || category === 'all' || category === 'movie' || category === 'documentary' || category === 'short') {
        if (this.hasTmdbKey()) {
          tasks.push({ name: 'tmdb-movie', run: this.searchTmdb(trimmed, 'movie') });
        }
        tasks.push({ name: 'imdb-suggestion', run: this.searchImdbSuggestions(trimmed, category) });
        tasks.push({ name: 'archive', run: this.searchArchiveMovies(trimmed, 8) });
      }

      if (!category || category === 'all' || category === 'series' || category === 'miniseries') {
        if (this.hasTmdbKey()) {
          tasks.push({ name: 'tmdb-tv', run: this.searchTmdb(trimmed, 'tv') });
        } else if (category === 'series' || category === 'miniseries') {
          tasks.push({ name: 'imdb-suggestion', run: this.searchImdbSuggestions(trimmed, category) });
        }
        tasks.push({ name: 'tvmaze', run: this.searchTvmaze(trimmed) });
      }

      if (!category || category === 'all' || category === 'anime') {
        tasks.push({ name: 'anilist', run: this.searchAniList(trimmed, 10) });
      }

      const providerTimings: ProviderTiming[] = [];
      const raw: MediaSummary[] = [];

      await Promise.all(
        tasks.map(async (t) => {
          const t0 = Date.now();
          try {
            const items = await t.run;
            providerTimings.push({
              provider: t.name,
              durationMs: Date.now() - t0,
              count: items.length,
            });
            raw.push(...items);
          } catch (err) {
            providerTimings.push({
              provider: t.name,
              durationMs: Date.now() - t0,
              count: 0,
              error: err instanceof Error ? err.message : 'Provider failed',
            });
          }
        })
      );

      const merged = deduplicateMediaResults(raw);
      const result: SearchBatchResult = {
        items: merged,
        providerTimings,
        cacheStatus: 'miss',
      };
      this.setCached(cacheKey, result, 5 * 60 * 1000);
      return result;
    };

    const promise = run().finally(() => {
      this.inFlightSearches.delete(cacheKey);
    });
    this.inFlightSearches.set(cacheKey, promise);
    return promise;
  }

  async getDetail(mediaId: string): Promise<MediaDetail | null> {
    const cached = this.getCached<MediaDetail>(`detail:${mediaId}`);
    if (cached) return cached;

    let detail: MediaDetail | null = null;
    if (mediaId.startsWith('tmdb:movie:')) {
      detail = await this.getTmdbMovieDetail(Number(mediaId.split(':')[2]));
    } else if (mediaId.startsWith('tmdb:tv:')) {
      detail = await this.getTmdbTvDetail(Number(mediaId.split(':')[2]));
    } else if (mediaId.startsWith('imdb:')) {
      detail = await this.getImdbDetail(mediaId.slice('imdb:'.length));
    } else if (mediaId.startsWith('tvmaze:')) {
      detail = await this.getTvmazeDetail(Number(mediaId.split(':')[1]));
    } else if (mediaId.startsWith('anilist:')) {
      detail = await this.getAniListDetail(Number(mediaId.split(':')[1]));
    } else if (mediaId.startsWith('archive:')) {
      detail = await this.getArchiveDetail(mediaId.slice('archive:'.length));
    }

    if (detail) {
      this.setCached(`detail:${mediaId}`, detail);
    }
    return detail;
  }

  // -------------------- TMDB --------------------
  private tmdbImage(path: string | null | undefined, size: 'original' | 'w500' | 'w342' | 'w1280'): string | undefined {
    if (!path) return undefined;
    return `https://image.tmdb.org/t/p/${size}${path}`;
  }

  private async fetchTmdbTrending(mediaType: 'movie' | 'tv'): Promise<MediaSummary[]> {
    if (!this.hasTmdbKey()) return [];
    const data = await fetchJsonWithTimeout<{ results: Array<Record<string, unknown>> }>(
      `https://api.themoviedb.org/3/trending/${mediaType}/week?api_key=${encodeURIComponent(this.config.tmdbApiKey)}&language=${encodeURIComponent(this.config.tmdbLanguage)}`
    );
    return (data.results || []).slice(0, 18).map((r) => this.mapTmdbSummary(r, mediaType));
  }

  private async searchTmdb(query: string, mediaType: 'movie' | 'tv'): Promise<MediaSummary[]> {
    if (!this.hasTmdbKey()) return [];
    const data = await fetchJsonWithTimeout<{ results: Array<Record<string, unknown>> }>(
      `https://api.themoviedb.org/3/search/${mediaType}?api_key=${encodeURIComponent(this.config.tmdbApiKey)}&query=${encodeURIComponent(query)}&language=${encodeURIComponent(this.config.tmdbLanguage)}`
    );
    return (data.results || []).slice(0, 12).map((r) => this.mapTmdbSummary(r, mediaType));
  }

  private mapTmdbSummary(r: Record<string, unknown>, mediaType: 'movie' | 'tv'): MediaSummary {
    const id = Number(r.id);
    const title = String(r.title || r.name || 'Untitled');
    const originalTitle = String(r.original_title || r.original_name || title);
    const dateStr = String(r.release_date || r.first_air_date || '');
    const releaseYear = dateStr ? parseInt(dateStr.slice(0, 4), 10) || undefined : undefined;
    const posterPath = r.poster_path as string | undefined;
    const backdropPath = r.backdrop_path as string | undefined;

    return {
      id: `tmdb:${mediaType}:${id}`,
      title,
      originalTitle,
      category: mediaType === 'movie' ? 'movie' : 'series',
      releaseYear,
      rating: typeof r.vote_average === 'number' ? Number(r.vote_average.toFixed(1)) : undefined,
      overview: typeof r.overview === 'string' ? r.overview : undefined,
      genres: [],
      originalLanguage: typeof r.original_language === 'string' ? r.original_language : undefined,
      externalIds: { tmdbId: id },
      artwork: {
        posterOriginal: this.tmdbImage(posterPath, 'original'),
        posterW500: this.tmdbImage(posterPath, 'w500'),
        posterW342: this.tmdbImage(posterPath, 'w342'),
        backdropOriginal: this.tmdbImage(backdropPath, 'original'),
        backdropW1280: this.tmdbImage(backdropPath, 'w1280'),
      },
      providerOrigin: 'tmdb',
    };
  }

  private async getTmdbMovieDetail(tmdbId: number): Promise<MediaDetail | null> {
    if (!this.hasTmdbKey()) return null;
    const data = await fetchJsonWithTimeout<Record<string, unknown>>(
      `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${encodeURIComponent(this.config.tmdbApiKey)}&append_to_response=credits,videos,similar,images`
    );
    const base = this.mapTmdbSummary(data, 'movie');
    const credits = (data.credits as { cast?: Array<Record<string, unknown>>; crew?: Array<Record<string, unknown>> }) || {};
    const cast: PersonSummary[] = (credits.cast || []).slice(0, 15).map((c) => ({
      id: `tmdb:person:${c.id}`,
      name: String(c.name || ''),
      role: 'actor',
      character: typeof c.character === 'string' ? c.character : undefined,
      profileUrl: this.tmdbImage(c.profile_path as string | undefined, 'w342'),
    }));
    const directors: PersonSummary[] = (credits.crew || [])
      .filter((c) => c.job === 'Director')
      .map((c) => ({
        id: `tmdb:person:${c.id}`,
        name: String(c.name || ''),
        role: 'director',
        profileUrl: this.tmdbImage(c.profile_path as string | undefined, 'w342'),
      }));
    const videos = ((data.videos as { results?: Array<Record<string, unknown>> })?.results || []);
    const trailer = videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer');
    const logos = ((data.images as { logos?: Array<{ file_path?: string }> })?.logos || []);

    return {
      ...base,
      runtimeMinutes: typeof data.runtime === 'number' ? data.runtime : undefined,
      releaseDate: typeof data.release_date === 'string' ? data.release_date : undefined,
      genres: ((data.genres as Array<{ name: string }>) || []).map((g) => g.name),
      externalIds: {
        tmdbId,
        imdbId: typeof data.imdb_id === 'string' ? data.imdb_id : undefined,
      },
      artwork: {
        ...base.artwork,
        logoUrl: logos[0]?.file_path ? this.tmdbImage(logos[0].file_path, 'original') : undefined,
      },
      productionCompanies: ((data.production_companies as Array<{ name: string }>) || []).map((p) => p.name),
      cast,
      crew: [],
      directors,
      trailerUrl: trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : undefined,
      similar: (((data.similar as { results?: Array<Record<string, unknown>> })?.results) || [])
        .slice(0, 8)
        .map((s) => this.mapTmdbSummary(s, 'movie')),
    };
  }

  private async getTmdbTvDetail(tmdbId: number): Promise<MediaDetail | null> {
    if (!this.hasTmdbKey()) return null;
    const data = await fetchJsonWithTimeout<Record<string, unknown>>(
      `https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${encodeURIComponent(this.config.tmdbApiKey)}&append_to_response=credits,videos,similar,external_ids`
    );
    const base = this.mapTmdbSummary(data, 'tv');
    const rawSeasons = (data.seasons as Array<Record<string, unknown>>) || [];
    const seasons: SeasonDetail[] = rawSeasons
      .filter((s) => Number(s.season_number) > 0)
      .map((s) => ({
        id: `tmdb:season:${tmdbId}:${s.season_number}`,
        seasonNumber: Number(s.season_number),
        title: String(s.name || `Season ${s.season_number}`),
        overview: typeof s.overview === 'string' ? s.overview : undefined,
        posterUrl: this.tmdbImage(s.poster_path as string | undefined, 'w500'),
        airDate: typeof s.air_date === 'string' ? s.air_date : undefined,
        episodeCount: Number(s.episode_count || 0),
        episodes: [],
      }));

    return {
      ...base,
      genres: ((data.genres as Array<{ name: string }>) || []).map((g) => g.name),
      productionCompanies: ((data.production_companies as Array<{ name: string }>) || []).map((p) => p.name),
      cast: [],
      crew: [],
      directors: [],
      seasons,
      similar: (((data.similar as { results?: Array<Record<string, unknown>> })?.results) || [])
        .slice(0, 8)
        .map((s) => this.mapTmdbSummary(s, 'tv')),
    };
  }

  // -------------------- TVmaze (no API key required) --------------------
  private async fetchTvmazePopular(): Promise<MediaSummary[]> {
    const shows = await fetchJsonWithTimeout<Array<Record<string, unknown>>>(
      'https://api.tvmaze.com/shows?page=0'
    );
    return shows
      .filter((s) => s.image && (s.rating as { average?: number })?.average)
      .sort(
        (a, b) =>
          ((b.rating as { average?: number })?.average ?? 0) -
          ((a.rating as { average?: number })?.average ?? 0)
      )
      .slice(0, 16)
      .map((s) => this.mapTvmazeShow(s));
  }

  private async searchTvmaze(query: string): Promise<MediaSummary[]> {
    const rows = await fetchJsonWithTimeout<Array<{ show: Record<string, unknown> }>>(
      `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`
    );
    return rows.slice(0, 12).map((r) => this.mapTvmazeShow(r.show));
  }

  private mapTvmazeShow(s: Record<string, unknown>): MediaSummary {
    const id = Number(s.id);
    const img = (s.image as { original?: string; medium?: string }) || {};
    const premiered = typeof s.premiered === 'string' ? s.premiered : '';
    const externals = (s.externals as { imdb?: string }) || {};
    const summaryText =
      typeof s.summary === 'string' ? s.summary.replace(/<[^>]+>/g, '').trim() : undefined;

    return {
      id: `tvmaze:${id}`,
      title: String(s.name || 'Untitled'),
      category: 'series',
      releaseYear: premiered ? parseInt(premiered.slice(0, 4), 10) || undefined : undefined,
      rating: (s.rating as { average?: number })?.average ?? undefined,
      runtimeMinutes: typeof s.averageRuntime === 'number' ? s.averageRuntime : undefined,
      overview: summaryText,
      genres: Array.isArray(s.genres) ? s.genres.map(String) : [],
      originalLanguage: typeof s.language === 'string' ? s.language : undefined,
      externalIds: {
        tvmazeId: id,
        imdbId: externals.imdb || undefined,
      },
      artwork: {
        posterOriginal: img.original,
        posterW500: img.original || img.medium,
        posterW342: img.medium,
        backdropOriginal: img.original,
      },
      providerOrigin: 'tvmaze',
    };
  }

  private async getTvmazeDetail(tvmazeId: number): Promise<MediaDetail | null> {
    const show = await fetchJsonWithTimeout<Record<string, unknown>>(
      `https://api.tvmaze.com/shows/${tvmazeId}?embed[]=episodes&embed[]=cast`
    );
    const base = this.mapTvmazeShow(show);
    const embedded = (show._embedded as {
      episodes?: Array<Record<string, unknown>>;
      cast?: Array<{ person: Record<string, unknown>; character: Record<string, unknown> }>;
    }) || {};

    const seasonMap = new Map<number, EpisodeDetail[]>();
    for (const ep of embedded.episodes || []) {
      const seasonNumber = Number(ep.season || 1);
      const list = seasonMap.get(seasonNumber) || [];
      const img = (ep.image as { original?: string; medium?: string }) || {};
      list.push({
        id: `tvmaze:ep:${ep.id}`,
        seriesId: base.id,
        seasonNumber,
        episodeNumber: Number(ep.number || 1),
        title: String(ep.name || `Episode ${ep.number}`),
        overview:
          typeof ep.summary === 'string' ? ep.summary.replace(/<[^>]+>/g, '').trim() : undefined,
        airDate: typeof ep.airdate === 'string' ? ep.airdate : undefined,
        runtimeMinutes: typeof ep.runtime === 'number' ? ep.runtime : undefined,
        stillUrl: img.original || img.medium,
        rating: (ep.rating as { average?: number })?.average ?? undefined,
      });
      seasonMap.set(seasonNumber, list);
    }

    const seasons: SeasonDetail[] = Array.from(seasonMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([seasonNumber, eps]) => ({
        id: `tvmaze:season:${tvmazeId}:${seasonNumber}`,
        seasonNumber,
        title: `Season ${seasonNumber}`,
        episodeCount: eps.length,
        episodes: eps,
      }));

    const cast: PersonSummary[] = (embedded.cast || []).slice(0, 15).map((c) => ({
      id: `tvmaze:person:${c.person.id}`,
      name: String(c.person.name || ''),
      role: 'actor',
      character: String(c.character?.name || ''),
      profileUrl: (c.person.image as { medium?: string })?.medium,
    }));

    return {
      ...base,
      releaseDate: typeof show.premiered === 'string' ? show.premiered : undefined,
      productionCompanies: [],
      cast,
      crew: [],
      directors: [],
      seasons,
      similar: [],
    };
  }

  // -------------------- AniList (no API key required) --------------------
  private async queryAniList<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await fetchJsonWithTimeout<{ data: T }>('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    return res.data;
  }

  private async fetchAniListTrending(perPage = 12): Promise<MediaSummary[]> {
    const gql = `query ($perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(type: ANIME, sort: TRENDING_DESC, isAdult: false) {
          id title { romaji english native }
          seasonYear averageScore duration description(asHtml: false) genres
          coverImage { extraLarge large medium }
          bannerImage
        }
      }
    }`;
    const data = await this.queryAniList<{ Page: { media: Array<Record<string, unknown>> } }>(gql, {
      perPage,
    });
    return (data.Page?.media || []).map((m) => this.mapAniListMedia(m));
  }

  private async searchAniList(search: string, perPage = 10): Promise<MediaSummary[]> {
    const gql = `query ($search: String, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(type: ANIME, search: $search, isAdult: false) {
          id title { romaji english native }
          seasonYear averageScore duration description(asHtml: false) genres
          coverImage { extraLarge large medium }
          bannerImage
        }
      }
    }`;
    const data = await this.queryAniList<{ Page: { media: Array<Record<string, unknown>> } }>(gql, {
      search,
      perPage,
    });
    return (data.Page?.media || []).map((m) => this.mapAniListMedia(m));
  }

  private async getAniListDetail(anilistId: number): Promise<MediaDetail | null> {
    const gql = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id title { romaji english native }
        seasonYear averageScore duration episodes description(asHtml: false) genres
        coverImage { extraLarge large medium }
        bannerImage
        trailer { id site }
        studios(isMain: true) { nodes { name } }
      }
    }`;
    const data = await this.queryAniList<{ Media: Record<string, unknown> }>(gql, { id: anilistId });
    if (!data.Media) return null;
    const base = this.mapAniListMedia(data.Media);
    const epCount = Number(data.Media.episodes || 0);
    const episodes: EpisodeDetail[] = Array.from({ length: Math.min(epCount, 50) }, (_, idx) => ({
      id: `anilist:ep:${anilistId}:${idx + 1}`,
      seriesId: base.id,
      seasonNumber: 1,
      episodeNumber: idx + 1,
      title: `Episode ${idx + 1}`,
      runtimeMinutes: base.runtimeMinutes,
    }));

    const trailer = data.Media.trailer as { id?: string; site?: string } | null;

    return {
      ...base,
      productionCompanies: ((data.Media.studios as { nodes?: Array<{ name: string }> })?.nodes || []).map(
        (n) => n.name
      ),
      cast: [],
      crew: [],
      directors: [],
      trailerUrl:
        trailer?.site === 'youtube' && trailer.id
          ? `https://www.youtube.com/watch?v=${trailer.id}`
          : undefined,
      seasons:
        episodes.length > 0
          ? [
              {
                id: `anilist:season:${anilistId}:1`,
                seasonNumber: 1,
                title: 'Season 1',
                episodeCount: episodes.length,
                episodes,
              },
            ]
          : [],
      similar: [],
    };
  }

  private mapAniListMedia(m: Record<string, unknown>): MediaSummary {
    const id = Number(m.id);
    const titleObj = (m.title as { english?: string; romaji?: string; native?: string }) || {};
    const cover = (m.coverImage as { extraLarge?: string; large?: string; medium?: string }) || {};
    const score = typeof m.averageScore === 'number' ? Number((m.averageScore / 10).toFixed(1)) : undefined;

    return {
      id: `anilist:${id}`,
      title: titleObj.english || titleObj.romaji || 'Untitled Anime',
      originalTitle: titleObj.native || titleObj.romaji,
      category: 'anime',
      releaseYear: typeof m.seasonYear === 'number' ? m.seasonYear : undefined,
      rating: score,
      runtimeMinutes: typeof m.duration === 'number' ? m.duration : undefined,
      overview:
        typeof m.description === 'string'
          ? m.description.replace(/<[^>]+>/g, '').trim()
          : undefined,
      genres: Array.isArray(m.genres) ? m.genres.map(String) : [],
      originalLanguage: 'ja',
      externalIds: { anilistId: id },
      artwork: {
        posterOriginal: cover.extraLarge || cover.large,
        posterW500: cover.large || cover.extraLarge,
        posterW342: cover.medium,
        backdropOriginal: (m.bannerImage as string | undefined) || cover.extraLarge,
      },
      providerOrigin: 'anilist',
    };
  }

  // -------------------- Internet Archive Public Domain (no API key required) --------------------
  private async fetchArchivePublicDomainMovies(rows = 14): Promise<MediaSummary[]> {
    const q = 'collection:(feature_films) AND mediatype:(movies) AND format:(MPEG4 OR h.264)';
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&fl[]=description&fl[]=avg_rating&fl[]=subject&fl[]=licenseurl&sort[]=downloads+desc&rows=${rows}&page=1&output=json`;
    const data = await fetchJsonWithTimeout<{
      response: { docs: Array<Record<string, unknown>> };
    }>(url);

    return (data.response?.docs || [])
      .map((doc) => this.mapArchiveDoc(doc))
      .filter((item) => !isReleaseStyleTitle(item.title));
  }

  private async fetchArchiveCollectionMovies(collectionExpr: string, rows = 12): Promise<MediaSummary[]> {
    const q = `collection:(${collectionExpr}) AND mediatype:(movies) AND format:(MPEG4 OR h.264)`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&fl[]=description&fl[]=avg_rating&fl[]=subject&fl[]=licenseurl&sort[]=downloads+desc&rows=${rows}&page=1&output=json`;
    const data = await fetchJsonWithTimeout<{
      response: { docs: Array<Record<string, unknown>> };
    }>(url, {}, 3000);

    return (data.response?.docs || [])
      .map((doc) => this.mapArchiveDoc(doc))
      .filter((item) => !isReleaseStyleTitle(item.title));
  }

  private async fetchCinemetaTrendingMovies(limit = 24): Promise<MediaSummary[]> {
    const data = await fetchJsonWithTimeout<{
      metas?: Array<{
        id: string;
        type?: string;
        name: string;
        poster?: string;
        background?: string;
        releaseInfo?: string;
        description?: string;
        genres?: string[];
        imdbRating?: string;
      }>;
    }>('https://v3-cinemeta.strem.io/catalog/movie/top.json', {}, 3500);

    return (data.metas || [])
      .filter((m) => m.id && m.name && m.poster)
      .slice(0, limit)
      .map((m) => {
        const yearMatch = m.releaseInfo?.match(/((?:19|20)\d{2})/);
        const year = yearMatch ? parseInt(yearMatch[1]!, 10) : undefined;
        const rating = m.imdbRating ? parseFloat(m.imdbRating) : undefined;
        const imdbId = m.id.startsWith('tt') ? m.id : undefined;
        return {
          id: imdbId ? `imdb:${imdbId}` : m.id,
          title: m.name,
          category: 'movie',
          releaseYear: year,
          rating: Number.isFinite(rating) ? rating : undefined,
          overview: m.description,
          genres: m.genres || [],
          externalIds: imdbId ? { imdbId } : {},
          artwork: {
            posterOriginal: m.poster,
            posterW500: m.poster,
            backdropOriginal: m.background || m.poster,
          },
          providerOrigin: 'imdb',
          hasPlayableSource: false,
          availabilityStatus: 'unavailable',
        } satisfies MediaSummary;
      });
  }

  private async searchArchiveMovies(query: string, rows = 8): Promise<MediaSummary[]> {
    const cleanQ = query.replace(/["()]/g, ' ').trim();
    if (!cleanQ) return [];
    const q = `title:("${cleanQ}") AND collection:(feature_films OR classic_tv OR prelinger OR silent_films OR film_noir OR sci_fi_horror) AND mediatype:(movies) AND format:(MPEG4 OR h.264)`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&fl[]=description&fl[]=avg_rating&fl[]=subject&fl[]=licenseurl&sort[]=downloads+desc&rows=${rows}&page=1&output=json`;
    const data = await fetchJsonWithTimeout<{
      response: { docs: Array<Record<string, unknown>> };
    }>(url, {}, 2200);

    return (data.response?.docs || [])
      .map((doc) => {
        const license = typeof doc.licenseurl === 'string' ? doc.licenseurl.trim() : '';
        return this.mapArchiveDoc(doc, license || undefined);
      })
      .filter((item) => !isReleaseStyleTitle(item.title))
      .filter((item) => evaluateTitleSimilarity(query, item.title).outcome === 'ACCEPT');
  }

  private mapArchiveDoc(doc: Record<string, unknown>, licenseUrl?: string): MediaSummary {
    const identifier = String(doc.identifier || '');
    const title = Array.isArray(doc.title) ? String(doc.title[0]) : String(doc.title || identifier);
    const yearRaw = Array.isArray(doc.year) ? doc.year[0] : doc.year;
    const year = yearRaw ? parseInt(String(yearRaw), 10) || undefined : undefined;
    const desc = Array.isArray(doc.description)
      ? String(doc.description[0])
      : typeof doc.description === 'string'
        ? doc.description
        : undefined;
    const subjects = Array.isArray(doc.subject)
      ? doc.subject.map(String).slice(0, 4)
      : typeof doc.subject === 'string'
        ? doc.subject.split(';').map((s) => s.trim()).slice(0, 4)
        : ['Public Domain'];

    const poster = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;

    const resolvedLicenseUrl =
      licenseUrl || (typeof doc.licenseurl === 'string' ? doc.licenseurl.trim() : undefined);
    const lowerLic = (resolvedLicenseUrl || '').toLowerCase();
    const isClaimedPd =
      lowerLic.includes('creativecommons.org') || lowerLic.includes('publicdomain');

    return {
      id: `archive:${identifier}`,
      title,
      category: 'movie',
      releaseYear: year,
      rating: typeof doc.avg_rating === 'number' ? Number(doc.avg_rating) : undefined,
      overview: desc
        ?.replace(/<[^>]+>/g, ' ')
        .replace(/\s+([.,!?;:])/g, '$1')
        .replace(/\s+/g, ' ')
        .trim(),
      genres: subjects.length ? subjects : ['Archive'],
      externalIds: { archiveId: identifier },
      artwork: {
        posterOriginal: poster,
        posterW500: poster,
        backdropOriginal: poster,
      },
      providerOrigin: 'archive',
      hasPlayableSource: false,
      availabilityStatus: 'unavailable',
      rights: {
        metadataSource: 'archive.org',
        originalLicenseUrl: resolvedLicenseUrl,
        licenseIdentifier: isClaimedPd ? 'claimed-cc-or-pd' : undefined,
        rightsStatus: isClaimedPd ? 'claimed' : 'unknown',
        verificationMethod: 'archive_metadata_licenseurl',
        verifiedAt: new Date().toISOString(),
      },
    };
  }

  // -------------------- IMDb Public Suggestion Metadata (no API key required) --------------------
  private async searchImdbSuggestions(
    query: string,
    category?: ContentCategory | 'all'
  ): Promise<MediaSummary[]> {
    const cleaned = query.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
    const firstChar = cleaned[0] || 'x';
    if (!/[a-z0-9]/.test(firstChar)) return [];

    const url = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleaned)}.json`;
    const data = await fetchJsonWithTimeout<{
      d?: Array<{
        id: string;
        l: string;
        y?: number;
        q?: string;
        qid?: string;
        s?: string;
        i?: { imageUrl?: string };
      }>;
    }>(url, {}, 2500);

    const out: MediaSummary[] = [];
    for (const item of data.d || []) {
      if (!item.id?.startsWith('tt') || !item.l) continue;
      const mappedCat: ContentCategory =
        item.qid === 'tvSeries' || item.qid === 'tvMiniSeries'
          ? 'series'
          : item.qid === 'short'
            ? 'short'
            : 'movie';

      if (category && category !== 'all' && category !== mappedCat) continue;

      const poster = item.i?.imageUrl;
      out.push({
        id: `imdb:${item.id}`,
        title: item.l,
        category: mappedCat,
        releaseYear: item.y,
        overview: item.s ? `Starring ${item.s}` : undefined,
        genres: [],
        externalIds: { imdbId: item.id },
        artwork: {
          posterOriginal: poster,
          posterW500: poster,
        },
        providerOrigin: 'imdb',
        hasPlayableSource: false,
        availabilityStatus: 'unavailable',
      });
    }
    return out;
  }

  private async getImdbDetail(imdbId: string): Promise<MediaDetail | null> {
    const cleaned = imdbId.trim().toLowerCase();
    const url = `https://v3.sg.media-imdb.com/suggestion/t/${encodeURIComponent(cleaned)}.json`;
    const data = await fetchJsonWithTimeout<{
      d?: Array<{
        id: string;
        l: string;
        y?: number;
        q?: string;
        qid?: string;
        s?: string;
        i?: { imageUrl?: string };
      }>;
    }>(url);

    const hit = (data.d || []).find((d) => d.id.toLowerCase() === cleaned) || data.d?.[0];
    if (!hit) return null;

    const category: ContentCategory =
      hit.qid === 'tvSeries' || hit.qid === 'tvMiniSeries' ? 'series' : 'movie';
    const poster = hit.i?.imageUrl;
    const cast: PersonSummary[] = (hit.s || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name, i) => ({
        id: `imdb:person:${i}`,
        name,
        role: 'actor',
      }));

    return {
      id: `imdb:${hit.id}`,
      title: hit.l,
      category,
      releaseYear: hit.y,
      overview: hit.s ? `Featuring ${hit.s}.` : undefined,
      genres: [],
      externalIds: { imdbId: hit.id },
      artwork: {
        posterOriginal: poster,
        posterW500: poster,
        backdropOriginal: poster,
      },
      providerOrigin: 'imdb',
      hasPlayableSource: false,
      availabilityStatus: 'unavailable',
      productionCompanies: [],
      cast,
      crew: [],
      directors: [],
      similar: [],
    };
  }

  private async getArchiveDetail(identifier: string): Promise<MediaDetail | null> {
    const meta = await fetchJsonWithTimeout<{
      metadata?: Record<string, unknown>;
    }>(`https://archive.org/metadata/${encodeURIComponent(identifier)}`);

    const m = meta.metadata;
    if (!m) return null;

    const base = this.mapArchiveDoc({ ...m, identifier });
    const director = Array.isArray(m.director)
      ? m.director.map(String)
      : typeof m.director === 'string'
        ? [m.director]
        : [];

    return {
      ...base,
      releaseDate: typeof m.date === 'string' ? m.date : undefined,
      productionCompanies: typeof m.publisher === 'string' ? [m.publisher] : [],
      cast: [],
      crew: [],
      directors: director.map((d, i) => ({
        id: `archive:dir:${i}`,
        name: d,
        role: 'director',
      })),
      similar: [],
    };
  }
}
