import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { MediaSummary } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { MediaCard } from '../components/MediaCard.js';
import { pageVariants } from '../design/motion.js';

export function WatchlistPage() {
  const [items, setItems] = useState<MediaSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .getWatchlist()
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, []);

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-6 pb-14"
    >
      <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">Watchlist</h1>
      {loading ? (
        <div className="neu-raised h-48 animate-pulse rounded-[20px]" />
      ) : items.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-12 text-center text-[14px] text-[#A0A5AD]">
          Your watchlist is empty. Save movies or series to find them here later.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.map((item) => (
            <MediaCard key={item.id} item={item} widthClass="w-full" />
          ))}
        </div>
      )}
    </motion.div>
  );
}
