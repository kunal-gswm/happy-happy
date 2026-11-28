import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Cpu, HardDrive, MonitorPlay, Server, XCircle } from 'lucide-react';
import type { UserPreferences, VlcStatus } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { pageVariants } from '../design/motion.js';

export function SettingsPage() {
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [vlc, setVlc] = useState<VlcStatus | null>(null);
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.getHealth>> | null>(null);
  const [libraryStats, setLibraryStats] = useState<{ totalBytes: number; fileCount: number } | null>(
    null
  );
  const [providers, setProviders] = useState<
    Array<{ id: string; name: string; type: string; enabled: boolean; priority: number }>
  >([]);
  const [searchMetrics, setSearchMetrics] = useState<
    Awaited<ReturnType<typeof api.getSearchDiagnostics>>['metrics']
  >([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.getPreferences(),
      api.getVlcStatus(),
      api.getProviders(),
      api.getHealth(),
      api.getLibraryFolders(),
      api.getSearchDiagnostics(),
    ]).then(([p, v, prov, h, lib, diag]) => {
      setPrefs(p.preferences);
      setVlc(v);
      setProviders(prov.providers);
      setHealth(h);
      setLibraryStats(lib.stats);
      setSearchMetrics(diag.metrics);
    });
  }, []);

  const updatePref = async (patch: Partial<UserPreferences>) => {
    const res = await api.updatePreferences(patch);
    setPrefs(res.preferences);
    setSavedMsg('Preferences saved');
    window.setTimeout(() => setSavedMsg(null), 2000);
  };

  if (!prefs) {
    return <div className="neu-raised h-72 animate-pulse rounded-[20px]" />;
  }

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-8 pb-16"
    >
      <div className="flex items-center justify-between">
        <h1 className="text-[26px] font-semibold tracking-tight text-[#F0F1F3]">
          Settings & System Diagnostics
        </h1>
        {savedMsg && (
          <span className="neu-recessed rounded-[8px] px-3 py-1.5 text-[12px] font-medium text-[#80B89B]">
            {savedMsg}
          </span>
        )}
      </div>

      {/* Two-column Neumorphic Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Playback & Subtitles */}
        <section className="neu-raised space-y-5 rounded-[20px] p-6">
          <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
            <MonitorPlay className="h-4 w-4" />
            Playback & Subtitles
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-[12px] text-[#707782]">Default Player</label>
              <select
                value={prefs.preferredPlayer}
                onChange={(e) =>
                  void updatePref({ preferredPlayer: e.target.value as 'internal' | 'vlc' })
                }
                className="neu-recessed mt-1.5 w-full rounded-[10px] px-3 py-2 text-[13px] text-[#F0F1F3]"
              >
                <option value="internal">Internal Custom Player</option>
                <option value="vlc">External VLC Player</option>
              </select>
            </div>

            <div>
              <label className="text-[12px] text-[#707782]">Max Concurrent Downloads</label>
              <input
                type="number"
                min={1}
                max={8}
                value={prefs.maxConcurrentDownloads}
                onChange={(e) =>
                  void updatePref({ maxConcurrentDownloads: Number(e.target.value) })
                }
                className="neu-recessed mt-1.5 w-full rounded-[10px] px-3 py-2 text-[13px] text-[#F0F1F3]"
              />
            </div>

            <div>
              <label className="text-[12px] text-[#707782]">
                Subtitle Size ({prefs.subtitleFontSize}px)
              </label>
              <input
                type="range"
                min={14}
                max={32}
                value={prefs.subtitleFontSize}
                onChange={(e) => void updatePref({ subtitleFontSize: Number(e.target.value) })}
                className="mt-3 w-full accent-[#A8B9D1]"
              />
            </div>

            <div className="flex items-center justify-between pt-4">
              <span className="text-[13px] text-[#A0A5AD]">Reduced Motion</span>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.reducedMotion}
                onClick={() => void updatePref({ reducedMotion: !prefs.reducedMotion })}
                className="neu-recessed relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors"
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full transition-transform duration-150 ${
                    prefs.reducedMotion
                      ? 'translate-x-5 bg-[#A8B9D1]'
                      : 'translate-x-0 bg-[#707782]'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Application & Updates */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6">
          <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
            <Server className="h-4 w-4" />
            Application & Updates
          </div>
          <p className="text-[13px] text-[#A0A5AD]">
            Happy Happy works out of the box with zero API keys or database setup required.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={async () => {
                if (window.happyHappyDesktop?.checkForUpdates) {
                  const res = await window.happyHappyDesktop.checkForUpdates();
                  setUpdateStatus(
                    res.available
                      ? `Update v${res.version} available (current v${res.currentVersion})`
                      : res.message || `Up to date (v${res.currentVersion})`
                  );
                } else {
                  setUpdateStatus('Web edition is always up to date.');
                }
              }}
              className="neu-btn rounded-[10px] px-4 py-2 text-[13px] font-medium text-[#F0F1F3]"
            >
              Check for Updates
            </button>
            {updateStatus && <span className="text-[12px] text-[#A8B9D1]">{updateStatus}</span>}
          </div>
        </section>

        {/* Collapsible Advanced Integrations & Diagnostics */}
        <div className="lg:col-span-2">
          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="neu-btn rounded-[12px] px-4 py-2.5 text-[13px] font-medium text-[#A0A5AD] hover:text-[#F0F1F3]"
          >
            {showAdvanced ? 'Hide Advanced Integrations & Diagnostics' : 'Show Advanced Integrations & Diagnostics'}
          </button>
        </div>

        {showAdvanced && (
          <>
        {/* Authorized Source Providers */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6 lg:col-span-2">
          <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
            <Server className="h-4 w-4" />
            Authorized Source Providers
          </div>
          <div className="divide-y divide-white/[0.04]">
            {providers.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                <div>
                  <div className="text-[14px] font-semibold text-[#F0F1F3]">{p.name}</div>
                  <div className="text-[12px] text-[#707782]">
                    Type: {p.type} • Priority {p.priority}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={p.enabled}
                  onClick={async () => {
                    const enabled = !p.enabled;
                    await api.setProviderEnabled(p.id, enabled);
                    setProviders((prev) =>
                      prev.map((item) => (item.id === p.id ? { ...item, enabled } : item))
                    );
                  }}
                  className="neu-recessed relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors"
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full transition-transform duration-150 ${
                      p.enabled ? 'translate-x-5 bg-[#A8B9D1]' : 'translate-x-0 bg-[#707782]'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Technical Diagnostics */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6 lg:col-span-2">
          <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
            <Cpu className="h-4 w-4" />
            Technical Diagnostics & Runtime Health
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="neu-recessed rounded-[14px] p-4">
              <div className="text-[11px] uppercase tracking-wider text-[#707782]">Backend</div>
              <div className="mt-1.5 flex items-center gap-2 text-[14px] font-semibold text-[#F0F1F3]">
                <CheckCircle2 className="h-4 w-4 text-[#80B89B]" />
                {health?.status === 'ok' ? 'Online' : 'Checking'}
              </div>
              <div className="mt-1 text-[12px] text-[#A0A5AD]">DB: {health?.dbMode || '—'}</div>
            </div>

            <div className="neu-recessed rounded-[14px] p-4">
              <div className="text-[11px] uppercase tracking-wider text-[#707782]">
                FFmpeg / FFprobe
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[14px] font-semibold text-[#F0F1F3]">
                {health?.ffmpeg.ffmpeg && health?.ffmpeg.ffprobe ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-[#80B89B]" /> Available
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 text-[#D4AD76]" /> Not Found
                  </>
                )}
              </div>
              <div className="mt-1 text-[12px] text-[#A0A5AD]">MKV Inspection & Remuxing</div>
            </div>

            <div className="neu-recessed rounded-[14px] p-4">
              <div className="text-[11px] uppercase tracking-wider text-[#707782]">
                VLC Media Player
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[14px] font-semibold text-[#F0F1F3]">
                {vlc?.detected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-[#80B89B]" /> Detected
                  </>
                ) : (
                  <>
                    <XCircle className="h-4 w-4 text-[#D4AD76]" /> Not Detected
                  </>
                )}
              </div>
              <div className="mt-1 truncate text-[12px] text-[#A0A5AD]">
                {vlc?.executablePath || 'Install VLC for external playback'}
              </div>
            </div>

            <div className="neu-recessed rounded-[14px] p-4">
              <div className="text-[11px] uppercase tracking-wider text-[#707782]">
                Local Storage
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[14px] font-semibold text-[#F0F1F3]">
                <HardDrive className="h-4 w-4 text-[#A8B9D1]" />
                {libraryStats
                  ? `${(libraryStats.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                  : '0 MB'}
              </div>
              <div className="mt-1 text-[12px] text-[#A0A5AD]">
                {libraryStats?.fileCount ?? 0} indexed local files
              </div>
            </div>
          </div>

          {searchMetrics.length > 0 && (
            <div className="neu-recessed mt-4 overflow-x-auto rounded-[14px] p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#707782]">
                Recent Search Performance Telemetry
              </div>
              <table className="w-full text-left text-[12px]">
                <thead className="text-[#707782]">
                  <tr>
                    <th className="py-1.5 pr-4">Query</th>
                    <th className="py-1.5 pr-4">Cache</th>
                    <th className="py-1.5 pr-4">Duration</th>
                    <th className="py-1.5 pr-4">Results</th>
                    <th className="py-1.5">Provider Breakdown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-[#A0A5AD]">
                  {searchMetrics.slice(0, 8).map((m) => (
                    <tr key={`${m.requestId}-${m.timestamp}`}>
                      <td className="py-1.5 pr-4 font-medium text-[#F0F1F3]">{m.query}</td>
                      <td className="py-1.5 pr-4 uppercase text-[#A8B9D1]">{m.cacheStatus}</td>
                      <td className="py-1.5 pr-4">{m.totalDurationMs}ms</td>
                      <td className="py-1.5 pr-4">
                        {m.resultCount} ({m.dedupedCount} deduped)
                      </td>
                      <td className="py-1.5 text-[11px]">
                        {m.providerTimings
                          .map((pt) => `${pt.provider}:${pt.durationMs}ms${pt.error ? ' (err)' : ''}`)
                          .join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
          </>
        )}
      </div>
    </motion.div>
  );
}
