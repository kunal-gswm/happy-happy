import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Play } from 'lucide-react';
import type { MediaSummary, WatchProgressItem } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { HeroBanner } from '../components/HeroBanner.js';
import { MediaRow } from '../components/MediaRow.js';
import { pageVariants } from '../design/motion.js';

export function HomePage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feeds, setFeeds] = useState<Awaited<ReturnType<typeof api.getHomeFeeds>> | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchProgressItem[]>([]);
  const [heroIndex, setHeroIndex] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([api.getHomeFeeds(), api.getContinueWatching()])
      .then(([homeData, progressData]) => {
        if (!active) return;
        setFeeds(homeData);
        setContinueWatching(progressData.items);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load discovery feeds');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!feeds?.featured?.length) return;
    const timer = window.setInterval(() => {
      setHeroIndex((idx) => (idx + 1) % feeds.featured.length);
    }, 9000);
    return () => window.clearInterval(timer);
  }, [feeds]);

  if (loading) {
    return (
      <div className="space-y-10 pb-12">
        <div className="neu-raised h-[460px] animate-pulse rounded-[24px] bg-[#22262C]" />
        <div className="flex gap-5 overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="neu-raised aspect-[2/3] w-44 shrink-0 animate-pulse rounded-[16px] bg-[#22262C]"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !feeds) {
    return (
      <div className="neu-raised rounded-[20px] p-6 text-[14px] text-[#CE8585]">
        {error || 'Unable to load discovery feeds.'}
      </div>
    );
  }

  const heroItem: MediaSummary | undefined = feeds.featured[heroIndex] || feeds.featured[0];

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-11 pb-14"
    >
      {heroItem && <HeroBanner item={heroItem} />}

      {continueWatching.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[22px] font-semibold tracking-tight text-[#F0F1F3] sm:text-[24px]">
              Continue Watching
            </h2>
            <Link to="/continue" className="text-[12px] font-medium text-[#A8B9D1] hover:underline">
              View All
            </Link>
          </div>
          <div className="flex gap-5 overflow-x-auto pb-4 pt-1">
            {continueWatching.map((item) => (
              <Link
                key={`${item.mediaId}-${item.episodeId || ''}`}
                to={`/media/${encodeURIComponent(item.mediaId)}`}
                className="neu-raised group relative w-68 shrink-0 overflow-hidden rounded-[16px] p-2.5 transition-transform duration-200 hover:-translate-y-1"
              >
                <div className="relative aspect-video overflow-hidden rounded-[10px] bg-[#14161A]">
                  {(item.backdropUrl || item.posterUrl) && (
                    <img
                      src={item.backdropUrl || item.posterUrl}
                      alt={item.title}
                      className="h-full w-full object-cover opacity-85 transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-[#14161A]/40 opacity-0 transition-opacity group-hover:opacity-100">
                    <div className="neu-btn-accent rounded-full p-2.5">
                      <Play className="h-4 w-4 fill-current" />
                    </div>
                  </div>
                </div>
                <div className="pt-3 px-0.5">
                  <div className="truncate text-[14px] font-semibold text-[#F0F1F3]">
                    {item.title}
                  </div>
                  <div className="neu-recessed mt-2.5 h-2 w-full overflow-hidden rounded-full p-[1px]">
                    <div
                      className="h-full rounded-full bg-[#A8B9D1]"
                      style={{ width: `${item.progressPercent}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#707782]">
                    <span>Resume</span>
                    <span>{item.progressPercent}%</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <MediaRow title="Trending Movies" items={feeds.trendingMovies} />
      <MediaRow title="Popular TV Shows" items={feeds.popularSeries} />
      <MediaRow title="Top Rated" items={feeds.topRated} />
      <MediaRow title="Anime Collection" items={feeds.trendingAnime} />
      <MediaRow
        title="Public Domain & Creative Commons"
        items={feeds.publicDomainClassics}
      />
      {feeds.genreCollections?.map((col) => (
        <MediaRow key={col.genre} title={col.genre} items={col.items} />
      ))}
    </motion.div>
  );
}
