import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Bookmark, Play, Star } from 'lucide-react';
import { resolvePosterUrl, type MediaSummary } from '@happy-happy/shared';

interface MediaCardProps {
  item: MediaSummary;
  widthClass?: string;
}

function getAvailabilityBadge(item: MediaSummary): { label: string; colorClass: string } | null {
  if (item.availabilityStatus === 'local' || item.providerOrigin === 'local') {
    return { label: 'Local', colorClass: 'text-[#80B89B]' };
  }
  if (item.availabilityStatus === 'jellyfin') {
    return { label: 'Jellyfin', colorClass: 'text-[#A8B9D1]' };
  }
  if (item.availabilityStatus === 'public_domain') {
    return { label: 'Public Domain', colorClass: 'text-[#80B89B]' };
  }
  if (item.hasPlayableSource) {
    return { label: 'Playable', colorClass: 'text-[#80B89B]' };
  }
  return null;
}

export function MediaCard({ item, widthClass = 'w-44 sm:w-[190px]' }: MediaCardProps) {
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  const primaryPoster = resolvePosterUrl(item.artwork, item.title, 'w500');
  const posterSrc = imgError ? resolvePosterUrl(undefined, item.title) : primaryPoster;

  useEffect(() => {
    setImgError(false);
    setImgLoaded(false);
  }, [item.id, primaryPoster]);

  const badge = getAvailabilityBadge(item);

  return (
    <motion.div
      whileHover={{ y: -4, scale: 1.02 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`group relative shrink-0 ${widthClass}`}
    >
      <Link
        to={`/media/${encodeURIComponent(item.id)}`}
        title={item.title}
        className="neu-raised block overflow-hidden rounded-[16px] p-2 transition-colors focus:outline-none focus:ring-2 focus:ring-[#A8B9D1]/60"
      >
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[12px] bg-[#14161A]">
          {!imgLoaded && <div className="absolute inset-0 animate-pulse bg-[#1C1F24]" />}
          <img
            src={posterSrc}
            alt={item.title}
            loading="lazy"
            onLoad={() => setImgLoaded(true)}
            onError={() => {
              setImgError(true);
              setImgLoaded(true);
            }}
            className={`h-full w-full object-cover transition-all duration-300 group-hover:scale-[1.03] ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />

          <div className="absolute inset-0 bg-gradient-to-t from-[#14161A]/95 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />

          {/* Truthful Availability & Resolution Badges */}
          <div className="absolute left-2 top-2 flex flex-wrap gap-1">
            {item.maxResolution && (
              <span className="rounded-[6px] bg-[#14161A]/85 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#F0F1F3] backdrop-blur-sm">
                {item.maxResolution}
              </span>
            )}
            {badge && (
              <span
                className={`rounded-[6px] bg-[#14161A]/85 px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${badge.colorClass}`}
              >
                {badge.label}
              </span>
            )}
          </div>

          {item.inWatchlist && (
            <div className="absolute right-2 top-2 rounded-[8px] bg-[#14161A]/80 p-1.5 text-[#A8B9D1]">
              <Bookmark className="h-3.5 w-3.5 fill-current" />
            </div>
          )}

          {/* Hover Quick Action */}
          <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <span className="neu-btn-accent inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-[11px] font-semibold">
              <Play className="h-3 w-3 fill-current" />
              Details
            </span>
            {typeof item.rating === 'number' && item.rating > 0 && (
              <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#14161A]/85 px-2 py-1 text-[11px] font-semibold text-[#D4AD76]">
                <Star className="h-3 w-3 fill-current" />
                {item.rating.toFixed(1)}
              </span>
            )}
          </div>
        </div>

        <div className="px-1 pt-2.5 pb-1">
          <h3 className="line-clamp-2 min-h-[38px] break-words text-[14px] font-semibold leading-snug text-[#F0F1F3]">
            {item.title}
          </h3>
          <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-[#707782]">
            {item.releaseYear && item.releaseYear >= 1888 && item.releaseYear <= 2035 ? (
              <span className="shrink-0">{item.releaseYear}</span>
            ) : (
              <span className="shrink-0">—</span>
            )}
            <span className="truncate uppercase tracking-wider">{item.category}</span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
