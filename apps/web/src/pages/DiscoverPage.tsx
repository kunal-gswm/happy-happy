import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { ContentCategory, MediaSummary, SearchFilters } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { MediaCard } from '../components/MediaCard.js';
import { pageVariants } from '../design/motion.js';

interface DiscoverPageProps {
  defaultCategory?: ContentCategory | 'all';
  heading?: string;
}

const RECENT_SEARCHES_KEY = 'hh_recent_searches';
const PAGE_SIZE = 24;

export function DiscoverPage({
  defaultCategory = 'all',
  heading = 'Discover & Search',
}: DiscoverPageProps) {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [category, setCategory] = useState<ContentCategory | 'all'>(defaultCategory);
  const [sortBy, setSortBy] = useState<SearchFilters['sortBy']>('popularity');
  const [yearFrom, setYearFrom] = useState('');
  const [genre, setGenre] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const [items, setItems] = useState<MediaSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerWarnings, setProviderWarnings] = useState<string[]>([]);

  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) || '[]') as string[];
    } catch {
      return [];
    }
  });

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    const qParam = searchParams.get('q');
    if (qParam !== null) setQuery(qParam);
  }, [searchParams]);

  useEffect(() => {
    setCategory(defaultCategory);
  }, [defaultCategory]);

  const executeSearch = useCallback(
    async (targetPage: number, append: boolean) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;

      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      if (!append) setProviderWarnings([]);

      try {
        const trimmed = query.trim();
        if (!trimmed) {
          const feeds = await api.getHomeFeeds();
          if (controller.signal.aborted || seq !== requestSeqRef.current) return;

          let list: MediaSummary[] = [];
          if (category === 'movie') list = feeds.trendingMovies;
          else if (category === 'series') list = feeds.popularSeries;
          else if (category === 'anime') list = feeds.trendingAnime;
          else
            list = [
              ...feeds.trendingMovies,
              ...feeds.popularSeries,
              ...feeds.trendingAnime,
            ];

          const unique = Array.from(new Map(list.map((i) => [i.id, i])).values());
          setItems(unique);
          setTotal(unique.length);
          setHasMore(false);
          setPage(1);
          return;
        }

        const res = await api.search(
          {
            query: trimmed,
            category,
            sortBy,
            genre: genre || undefined,
            yearFrom: yearFrom ? Number(yearFrom) : undefined,
            page: targetPage,
            limit: PAGE_SIZE,
          },
          controller.signal
        );

        if (controller.signal.aborted || seq !== requestSeqRef.current) return;

        setTotal(res.total);
        setPage(res.page);
        setHasMore(res.hasMore);
        const failures = res.telemetry?.providerFailures ?? [];
        setProviderWarnings(failures.map((f) => `${f.provider}: ${f.error}`));

        if (append) {
          setItems((prev) => {
            const seen = new Set(prev.map((p) => p.canonicalId || p.id));
            const next = [...prev];
            for (const item of res.items) {
              const key = item.canonicalId || item.id;
              if (!seen.has(key)) {
                seen.add(key);
                next.push(item);
              }
            }
            return next;
          });
        } else {
          setItems(res.items);
        }

        if (trimmed.length >= 3) {
          setRecentSearches((prev) => {
            const next = [trimmed, ...prev.filter((s) => s !== trimmed)].slice(0, 6);
            localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
            return next;
          });
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError' || seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [query, category, sortBy, genre, yearFrom]
  );

  useEffect(() => {
    const delay = query.trim() ? 280 : 0;
    const timer = window.setTimeout(() => {
      void executeSearch(1, false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [executeSearch, query]);

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-6 pb-14"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">{heading}</h1>
          {!loading && (
            <span className="text-[12px] font-medium text-[#707782]">
              {query.trim() ? `Search results • ${total}` : `Curated discovery • ${total}`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SearchFilters['sortBy'])}
            className="neu-recessed rounded-[10px] px-3 py-2 text-[12px] text-[#F0F1F3] focus:outline-none"
          >
            <option value="popularity">Relevance</option>
            <option value="rating">Highest Rating</option>
            <option value="releaseDate">Release Year</option>
            <option value="title">Title (A-Z)</option>
          </select>

          <button
            onClick={() => setShowFilters((s) => !s)}
            className={`neu-btn inline-flex items-center gap-2 rounded-[10px] px-3.5 py-2 text-[12px] font-medium ${
              showFilters ? 'text-[#A8B9D1]' : 'text-[#A0A5AD]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
          </button>
        </div>
      </div>

      {/* Single Primary Search Input */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#707782]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search movies, TV series, anime, or local library..."
          className="neu-recessed w-full rounded-[14px] py-3.5 pl-11 pr-10 text-[14px] text-[#F0F1F3] placeholder-[#707782] focus:outline-none focus:ring-1 focus:ring-[#A8B9D1]/40"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-[8px] p-1 text-[#707782] hover:text-[#F0F1F3]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Media-Type Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'movie', label: 'Movies' },
            { id: 'series', label: 'Series' },
            { id: 'anime', label: 'Anime' },
          ] as const
        ).map((pill) => (
          <button
            key={pill.id}
            onClick={() => setCategory(pill.id)}
            className={`rounded-[10px] px-4 py-1.5 text-[12px] font-medium transition-all ${
              category === pill.id
                ? 'neu-pressed text-[#A8B9D1]'
                : 'neu-btn text-[#A0A5AD] hover:text-[#F0F1F3]'
            }`}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {!query.trim() && recentSearches.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-[#707782]">Recent:</span>
          {recentSearches.map((term) => (
            <button
              key={term}
              onClick={() => setQuery(term)}
              className="neu-btn rounded-[8px] px-3 py-1 text-[12px] text-[#A0A5AD] hover:text-[#F0F1F3]"
            >
              {term}
            </button>
          ))}
        </div>
      )}

      {showFilters && (
        <div className="neu-raised grid grid-cols-1 gap-4 rounded-[20px] p-5 sm:grid-cols-2">
          <div>
            <label className="text-[12px] text-[#707782]">Genre</label>
            <input
              type="text"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              placeholder="e.g. Drama, Sci-Fi"
              className="neu-recessed mt-1.5 w-full rounded-[10px] px-3 py-2 text-[13px] text-[#F0F1F3]"
            />
          </div>
          <div>
            <label className="text-[12px] text-[#707782]">Year From</label>
            <input
              type="number"
              value={yearFrom}
              onChange={(e) => setYearFrom(e.target.value)}
              placeholder="e.g. 2010"
              className="neu-recessed mt-1.5 w-full rounded-[10px] px-3 py-2 text-[13px] text-[#F0F1F3]"
            />
          </div>
        </div>
      )}

      {providerWarnings.length > 0 && !error && (
        <div className="neu-recessed flex items-center gap-2.5 rounded-[14px] px-4 py-2.5 text-[12px] text-[#D4AD76]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Partial provider warning: {providerWarnings[0]}</span>
        </div>
      )}

      {error ? (
        <div className="neu-raised flex items-center justify-between rounded-[20px] p-6 text-[14px] text-[#CE8585]">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => void executeSearch(1, false)}
            className="neu-btn inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[12px] font-medium text-[#F0F1F3]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="neu-raised aspect-[2/3] animate-pulse rounded-[16px]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-12 text-center text-[14px] text-[#A0A5AD]">
          {query.trim()
            ? category === 'movie'
              ? 'No relevant movies found for this search.'
              : 'No relevant titles found for this search.'
            : 'No curated titles currently available. Check your connection or try searching.'}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {items.map((item) => (
              <MediaCard key={item.canonicalId || item.id} item={item} widthClass="w-full" />
            ))}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-4">
              <button
                onClick={() => void executeSearch(page + 1, true)}
                disabled={loadingMore}
                className="neu-btn rounded-[12px] px-6 py-2.5 text-[13px] font-semibold text-[#A8B9D1]"
              >
                {loadingMore ? 'Loading...' : 'Load More'}
              </button>
            </div>
          )}
        </>
      )}
    </motion.div>
  );
}
