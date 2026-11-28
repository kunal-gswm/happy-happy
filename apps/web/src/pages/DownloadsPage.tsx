import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Pause, Play, X } from 'lucide-react';
import type { DownloadJob } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { pageVariants } from '../design/motion.js';

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / 1024 ** i).toFixed(1)} ${units[i]}`;
}

export function DownloadsPage() {
  const [downloads, setDownloads] = useState<DownloadJob[]>([]);

  const load = async () => {
    const res = await api.getDownloads();
    setDownloads(res.downloads);
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-6 pb-14"
    >
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">
          Download Manager
        </h1>
        <p className="mt-1 text-[13px] text-[#707782]">
          Authorized downloads with HTTP Range resume, verification, and automatic library import.
        </p>
      </div>

      {downloads.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-12 text-center text-[14px] text-[#A0A5AD]">
          No downloads yet. Open any playable public-domain or authorized title and select Download.
        </div>
      ) : (
        <div className="space-y-4">
          {downloads.map((d) => {
            const isCompleted = d.status === 'completed';
            const isFailed = d.status === 'failed';
            return (
              <div
                key={d.id}
                className={`flex flex-col gap-4 rounded-[20px] p-5 sm:flex-row sm:items-center sm:justify-between ${
                  isCompleted ? 'neu-recessed' : 'neu-raised'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="truncate text-[15px] font-semibold text-[#F0F1F3]">
                      {d.title}
                    </span>
                    <span className="neu-recessed rounded-[6px] px-2 py-0.5 text-[11px] uppercase text-[#A8B9D1]">
                      {d.quality} • {d.format}
                    </span>
                    {d.importedToLibrary && (
                      <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#80B89B]/15 px-2 py-0.5 text-[11px] font-medium text-[#80B89B]">
                        <CheckCircle2 className="h-3 w-3" /> In Library
                      </span>
                    )}
                  </div>

                  <div className="neu-recessed h-2.5 w-full overflow-hidden rounded-full p-[1px]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isFailed
                          ? 'bg-[#CE8585]'
                          : isCompleted
                            ? 'bg-[#80B89B]'
                            : 'bg-[#A8B9D1]'
                      }`}
                      style={{ width: `${d.progressPercent}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#707782]">
                    <span
                      className={`font-medium capitalize ${
                        isCompleted
                          ? 'text-[#80B89B]'
                          : isFailed
                            ? 'text-[#CE8585]'
                            : 'text-[#F0F1F3]'
                      }`}
                    >
                      {d.status}
                    </span>
                    <span>
                      {formatBytes(d.downloadedBytes)}
                      {d.totalBytes > 0 ? ` / ${formatBytes(d.totalBytes)}` : ''} (
                      {d.progressPercent}%)
                    </span>
                    {d.speedBytesPerSec > 0 && (
                      <span className="text-[#A8B9D1]">{formatBytes(d.speedBytesPerSec)}/s</span>
                    )}
                    {d.etaSeconds !== null && <span>ETA {d.etaSeconds}s</span>}
                    {d.errorMessage && <span className="text-[#CE8585]">{d.errorMessage}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {d.status === 'downloading' && (
                    <button
                      onClick={() => void api.pauseDownload(d.id).then(load)}
                      className="neu-btn rounded-[10px] p-2.5 text-[#A0A5AD] hover:text-[#F0F1F3]"
                      title="Pause"
                    >
                      <Pause className="h-4 w-4" />
                    </button>
                  )}
                  {(d.status === 'paused' || d.status === 'failed') && (
                    <button
                      onClick={() => void api.resumeDownload(d.id).then(load)}
                      className="neu-btn rounded-[10px] p-2.5 text-[#A8B9D1]"
                      title="Resume / Retry"
                    >
                      <Play className="h-4 w-4" />
                    </button>
                  )}
                  {['queued', 'connecting', 'downloading', 'paused'].includes(d.status) && (
                    <button
                      onClick={() => void api.cancelDownload(d.id).then(load)}
                      className="neu-btn rounded-[10px] p-2.5 text-[#707782] hover:text-[#CE8585]"
                      title="Cancel"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
