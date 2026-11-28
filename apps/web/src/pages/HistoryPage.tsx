import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Clock } from 'lucide-react';
import { api } from '../api/client.js';
import { pageVariants } from '../design/motion.js';

export function HistoryPage() {
  const [items, setItems] = useState<
    Array<{ id: string; mediaId: string; title: string; posterUrl?: string; watchedAt: string }>
  >([]);

  useEffect(() => {
    api.getHistory().then((res) => setItems(res.items));
  }, []);

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-6 pb-14"
    >
      <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">Watch History</h1>
      {items.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-12 text-center text-[14px] text-[#A0A5AD]">
          No playback history recorded yet.
        </div>
      ) : (
        <div className="neu-raised divide-y divide-white/[0.04] rounded-[20px] p-2">
          {items.map((h) => (
            <Link
              key={h.id}
              to={`/media/${encodeURIComponent(h.mediaId)}`}
              className="flex items-center justify-between rounded-[12px] px-4 py-3.5 transition-colors hover:bg-[#272C33]"
            >
              <div className="flex items-center gap-3">
                <Clock className="h-4 w-4 text-[#A8B9D1]" />
                <span className="text-[14px] font-medium text-[#F0F1F3]">{h.title}</span>
              </div>
              <span className="text-[12px] text-[#707782]">
                {new Date(h.watchedAt).toLocaleString()}
              </span>
            </Link>
          ))}
        </div>
      )}
    </motion.div>
  );
}
