import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Play } from 'lucide-react';
import type { WatchProgressItem } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { pageVariants } from '../design/motion.js';

export function ContinueWatchingPage() {
  const [items, setItems] = useState<WatchProgressItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .getContinueWatching()
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, []);

  return (
    <motion.div variants={pageVariants} initial="initial" animate="animate" className="space-y-6 pb-12">
      <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">Continue Watching</h1>
      {loading ? (
        <div className="neu-raised h-48 animate-pulse rounded-[16px]" />
      ) : items.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-10 text-center text-[14px] text-[#A0A5AD]">
          No active playback progress yet. Start watching any title to resume later.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <Link
              key={`${item.mediaId}-${item.episodeId || ''}`}
              to={`/media/${encodeURIComponent(item.mediaId)}`}
              className="neu-raised group overflow-hidden rounded-[16px] p-3 transition-transform hover:-translate-y-1"
            >
              <div className="relative aspect-video overflow-hidden rounded-[12px] bg-[#14161A]">
                {(item.backdropUrl || item.posterUrl) && (
                  <img
                    src={item.backdropUrl || item.posterUrl}
                    alt={item.title}
                    className="h-full w-full object-cover opacity-85"
                  />
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-[#14161A]/40 opacity-0 transition-opacity group-hover:opacity-100">
                  <div className="neu-btn-accent rounded-full p-3">
                    <Play className="h-4 w-4 fill-current" />
                  </div>
                </div>
              </div>
              <div className="pt-3">
                <div className="truncate text-[15px] font-semibold text-[#F0F1F3]">{item.title}</div>
                <div className="neu-recessed mt-2.5 h-2 w-full overflow-hidden rounded-full">
                  <div
                    className="h-full rounded-full bg-[#A8B9D1]"
                    style={{ width: `${item.progressPercent}%` }}
                  />
                </div>
                <div className="mt-1.5 text-[12px] text-[#707782]">{item.progressPercent}% watched</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </motion.div>
  );
}
