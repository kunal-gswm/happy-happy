import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { FolderPlus, HardDrive, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { LocalLibraryFolder, LocalMediaFile } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { pageVariants } from '../design/motion.js';

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / 1024 ** i).toFixed(1)} ${units[i]}`;
}

export function LibraryPage() {
  const [folders, setFolders] = useState<LocalLibraryFolder[]>([]);
  const [files, setFiles] = useState<LocalMediaFile[]>([]);
  const [stats, setStats] = useState({ totalBytes: 0, fileCount: 0 });
  const [newPath, setNewPath] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState('movie');
  const [error, setError] = useState<string | null>(null);
  const [scanningId, setScanningId] = useState<string | null>(null);

  const load = async () => {
    const [folderRes, fileRes] = await Promise.all([api.getLibraryFolders(), api.getLibraryFiles()]);
    setFolders(folderRes.folders);
    setStats(folderRes.stats);
    setFiles(fileRes.files);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleChooseNativeFolder = async () => {
    setError(null);
    const selected = await window.happyHappyDesktop?.selectFolder();
    if (!selected) return;
    try {
      await api.addLibraryFolder(selected, undefined, newCategory);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add folder');
    }
  };

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!newPath.trim()) return;
    try {
      await api.addLibraryFolder(newPath.trim(), newLabel.trim() || undefined, newCategory);
      setNewPath('');
      setNewLabel('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add folder');
    }
  };

  const handleScan = async (id: string) => {
    setScanningId(id);
    try {
      await api.scanLibraryFolder(id);
      await load();
    } finally {
      setScanningId(null);
    }
  };

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-8 pb-14"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">
            My Local Library
          </h1>
          <p className="mt-1 text-[13px] text-[#707782]">
            Scan user-owned folders for movies, TV shows, and MKV/MP4 files.
          </p>
        </div>
        <div className="neu-raised flex items-center gap-2.5 rounded-[12px] px-4 py-2.5 text-[13px] text-[#A0A5AD]">
          <HardDrive className="h-4 w-4 text-[#A8B9D1]" />
          <span>
            {stats.fileCount} files • {formatBytes(stats.totalBytes)}
          </span>
        </div>
      </div>

      <form
        onSubmit={handleAddFolder}
        className="neu-raised grid grid-cols-1 gap-3 rounded-[20px] p-5 sm:grid-cols-4"
      >
        {window.happyHappyDesktop?.selectFolder ? (
          <div className="sm:col-span-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => void handleChooseNativeFolder()}
              className="neu-btn-accent inline-flex items-center gap-2 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold"
            >
              <FolderPlus className="h-4 w-4" />
              Choose Media Folder...
            </button>
            <span className="text-[12px] text-[#707782]">
              Select a folder from your computer to scan automatically
            </span>
          </div>
        ) : (
          <input
            type="text"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="Folder path (e.g. D:\Movies or /media/movies)"
            className="neu-recessed sm:col-span-2 rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder-[#707782] focus:outline-none"
          />
        )}
        <input
          type="text"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          placeholder="Label (optional)"
          className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder-[#707782] focus:outline-none"
        />
        <div className="flex gap-2">
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            className="neu-recessed rounded-[12px] px-3 py-2.5 text-[13px] text-[#F0F1F3]"
          >
            <option value="movie">Movies</option>
            <option value="series">TV Series</option>
            <option value="anime">Anime</option>
          </select>
          <button
            type="submit"
            className="neu-btn-accent inline-flex flex-1 items-center justify-center gap-1.5 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold"
          >
            <FolderPlus className="h-4 w-4" />
            Add
          </button>
        </div>
        {error && <div className="sm:col-span-4 text-[12px] text-[#CE8585]">{error}</div>}
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {folders.map((folder) => (
          <div
            key={folder.id}
            className="neu-raised flex items-center justify-between rounded-[16px] p-4"
          >
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[#F0F1F3]">{folder.label}</div>
              <div className="truncate text-[12px] text-[#A0A5AD]">{folder.path}</div>
              <div className="mt-1 text-[11px] text-[#707782]">
                {folder.itemCount} items • Category: {folder.category}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleScan(folder.id)}
                disabled={scanningId === folder.id}
                className="neu-btn rounded-[10px] p-2.5 text-[#A0A5AD] hover:text-[#F0F1F3]"
                title="Rescan Folder"
              >
                <RefreshCw
                  className={`h-4 w-4 ${scanningId === folder.id ? 'animate-spin' : ''}`}
                />
              </button>
              {folder.id !== 'folder:downloads' && (
                <button
                  onClick={async () => {
                    await api.removeLibraryFolder(folder.id);
                    await load();
                  }}
                  className="neu-btn rounded-[10px] p-2.5 text-[#707782] hover:text-[#CE8585]"
                  title="Remove Folder"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <section className="space-y-4">
        <h2 className="text-[20px] font-semibold text-[#F0F1F3]">
          Scanned Media Files ({files.length})
        </h2>
        {files.length === 0 ? (
          <div className="neu-raised rounded-[20px] p-10 text-center text-[14px] text-[#A0A5AD]">
            No local media files indexed yet. Add a folder above to scan your library.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {files.map((f) => (
              <Link
                key={f.id}
                to={`/media/${encodeURIComponent(`local:${f.id}`)}`}
                className="neu-raised flex items-center justify-between gap-3 rounded-[16px] p-4 transition-transform hover:-translate-y-0.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-[#F0F1F3]">
                    {f.parsedTitle}
                  </div>
                  <div className="truncate text-[12px] text-[#707782]">{f.fileName}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-[#A0A5AD]">
                    <span className="neu-recessed rounded-[6px] px-2 py-0.5 uppercase">
                      {f.format}
                    </span>
                    {f.resolution && (
                      <span className="neu-recessed rounded-[6px] px-2 py-0.5">
                        {f.resolution}
                      </span>
                    )}
                    <span className="py-0.5">{formatBytes(f.fileSizeBytes)}</span>
                  </div>
                </div>
                <div className="neu-btn-accent rounded-full p-2.5">
                  <Play className="h-3.5 w-3.5 fill-current" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </motion.div>
  );
}
