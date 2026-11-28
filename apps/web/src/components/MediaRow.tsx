import type { MediaSummary } from '@happy-happy/shared';
import { MediaCard } from './MediaCard.js';

interface MediaRowProps {
  title: string;
  items: MediaSummary[];
}

export function MediaRow({ title, items }: MediaRowProps) {
  if (!items || items.length === 0) return null;

  return (
    <section className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[20px] font-semibold tracking-tight text-[#F0F1F3] sm:text-[24px]">
          {title}
        </h2>
        <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-[#707782]">
          {items.length} titles
        </span>
      </div>
      <div className="no-scrollbar flex gap-5 overflow-x-auto pb-4 pt-1">
        {items.slice(0, 18).map((item) => (
          <MediaCard key={item.id} item={item} />
        ))}
      </div>
    </section>
  );
}
