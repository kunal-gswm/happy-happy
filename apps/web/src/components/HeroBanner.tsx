import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, Info, Play, Star } from 'lucide-react';
import { resolveBackdropUrl, resolvePosterUrl, type MediaSummary } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { heroTextVariants } from '../design/motion.js';

interface HeroBannerProps {
  item: MediaSummary;
}

export function HeroBanner({ item }: HeroBannerProps) {
  const [added, setAdded] = useState(Boolean(item.inWatchlist));
  const backdrop =
    resolveBackdropUrl(item.artwork) || resolvePosterUrl(item.artwork, item.title, 'original');

  const handleWatchlist = async () => {
    if (added) {
      await api.removeFromWatchlist(item.id);
      setAdded(false);
    } else {
      await api.addToWatchlist(item);
      setAdded(true);
    }
  };

  return (
    <section className="neu-raised relative overflow-hidden rounded-[24px] bg-[#1C1F24]">
      <div className="relative h-[420px] w-full sm:h-[490px] lg:h-[520px]">
        <AnimatePresence mode="wait">
          <motion.div
            key={item.id}
            initial={{ opacity: 0, scale: 1.04 }}
            animate={{ opacity: 0.62, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            <img
              src={backdrop}
              alt={item.title}
              className="h-full w-full object-cover object-center"
            />
          </motion.div>
        </AnimatePresence>

        {/* Cinematic Gradient Overlays */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#14161A] via-[#14161A]/80 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-l from-[#1C1F24]/70 via-transparent to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#14161A] via-transparent to-[#14161A]/20" />

        <motion.div
          key={`text-${item.id}`}
          variants={heroTextVariants}
          initial="initial"
          animate="animate"
          className="absolute bottom-0 left-0 right-0 flex flex-col justify-end p-6 sm:p-10 lg:p-12 md:max-w-3xl"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] font-medium text-[#A0A5AD]">
            <span className="neu-recessed rounded-[8px] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#A8B9D1]">
              Featured {item.category}
            </span>
            {item.releaseYear && (
              <span className="neu-recessed rounded-[8px] px-2.5 py-1">{item.releaseYear}</span>
            )}
            {item.runtimeMinutes && (
              <span className="neu-recessed rounded-[8px] px-2.5 py-1">
                {item.runtimeMinutes} min
              </span>
            )}
            {typeof item.rating === 'number' && item.rating > 0 && (
              <span className="neu-recessed inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-[#D4AD76]">
                <Star className="h-3.5 w-3.5 fill-current" />
                {item.rating.toFixed(1)}
              </span>
            )}
            {item.hasPlayableSource && (
              <span className="neu-recessed rounded-[8px] px-2.5 py-1 text-[#80B89B]">
                Verified Playable
              </span>
            )}
          </div>

          <h1 className="text-3xl font-bold leading-[1.08] tracking-tight text-[#F0F1F3] sm:text-5xl lg:text-[54px]">
            {item.title}
          </h1>

          {item.overview && (
            <p className="mt-3 line-clamp-3 max-w-2xl text-[14px] leading-relaxed text-[#A0A5AD] sm:text-[15px]">
              {item.overview}
            </p>
          )}

          {item.genres.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {item.genres.slice(0, 4).map((g) => (
                <span key={g} className="text-[12px] text-[#707782]">
                  #{g}
                </span>
              ))}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              to={`/media/${encodeURIComponent(item.id)}`}
              className="neu-btn-accent inline-flex items-center gap-2 rounded-[12px] px-5 py-3 text-[14px] font-semibold"
            >
              <Play className="h-4 w-4 fill-current" />
              Watch Now
            </Link>
            <Link
              to={`/media/${encodeURIComponent(item.id)}`}
              className="neu-btn inline-flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-medium text-[#F0F1F3]"
            >
              <Info className="h-4 w-4 text-[#A8B9D1]" />
              More Information
            </Link>
            <button
              onClick={() => void handleWatchlist()}
              className={`neu-btn inline-flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-medium ${
                added ? 'text-[#A8B9D1]' : 'text-[#A0A5AD]'
              }`}
            >
              <Bookmark className={`h-4 w-4 ${added ? 'fill-current text-[#A8B9D1]' : ''}`} />
              {added ? 'Saved' : 'Watchlist'}
            </button>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
