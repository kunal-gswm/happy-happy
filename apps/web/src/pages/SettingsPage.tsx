import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Cpu, HardDrive, MonitorPlay, Plus, Radio, RefreshCw, Server, Trash2, XCircle } from 'lucide-react';
import type { EpgSourceDto, IptvPlaylistDto, UserPreferences, VlcStatus } from '@happy-happy/shared';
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
  const [addons, setAddons] = useState<Awaited<ReturnType<typeof api.getAddons>>['addons']>([]);
  const [addonUrl, setAddonUrl] = useState('');
  const [addonTrustedLocal, setAddonTrustedLocal] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);
  const [addonStatusMsg, setAddonStatusMsg] = useState<string | null>(null);

  const [playlists, setPlaylists] = useState<IptvPlaylistDto[]>([]);
  const [plName, setPlName] = useState('');
  const [plType, setPlType] = useState<'url' | 'file'>('url');
  const [plValue, setPlValue] = useState('');
  const [plEpgUrl, setPlEpgUrl] = useState('');
  const [plTrustedLocal, setPlTrustedLocal] = useState(false);
  const [plMsg, setPlMsg] = useState<string | null>(null);
  const [plErr, setPlErr] = useState<string | null>(null);

  const [epgSources, setEpgSources] = useState<EpgSourceDto[]>([]);
  const [epgName, setEpgName] = useState('');
  const [epgType, setEpgType] = useState<'url' | 'file'>('url');
  const [epgValue, setEpgValue] = useState('');
  const [epgTrustedLocal, setEpgTrustedLocal] = useState(false);
  const [epgMsg, setEpgMsg] = useState<string | null>(null);
  const [epgErr, setEpgErr] = useState<string | null>(null);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const reloadAddons = async () => {
    const [res, prov] = await Promise.all([api.getAddons(), api.getProviders()]);
    setAddons(res.addons);
    setProviders(prov.providers);
  };

  const reloadIptv = async () => {
    const [plRes, epgRes] = await Promise.all([api.getIptvPlaylists(), api.getEpgSources()]);
    setPlaylists(plRes.playlists);
    setEpgSources(epgRes.sources);
  };

  useEffect(() => {
    Promise.all([
      api.getPreferences(),
      api.getVlcStatus(),
      api.getProviders(),
      api.getHealth(),
      api.getLibraryFolders(),
      api.getSearchDiagnostics(),
      api.getAddons(),
      api.getIptvPlaylists(),
      api.getEpgSources(),
    ]).then(([p, v, prov, h, lib, diag, addRes, plRes, epgRes]) => {
      setPrefs(p.preferences);
      setVlc(v);
      setProviders(prov.providers);
      setHealth(h);
      setLibraryStats(lib.stats);
      setSearchMetrics(diag.metrics);
      setAddons(addRes.addons);
      setPlaylists(plRes.playlists);
      setEpgSources(epgRes.sources);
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
        {/* Streaming Addons */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
              <Plus className="h-4 w-4" />
              Streaming Addons (Stremio / Streambert-Compatible)
            </div>
            {addonStatusMsg && (
              <span className="text-[12px] text-[#80B89B]">{addonStatusMsg}</span>
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setAddonError(null);
              setAddonStatusMsg(null);
              if (!addonUrl.trim()) return;
              try {
                await api.addAddon(addonUrl.trim(), addonTrustedLocal);
                setAddonUrl('');
                setAddonTrustedLocal(false);
                await reloadAddons();
                setAddonStatusMsg('Addon added and manifest verified.');
              } catch (err) {
                setAddonError(err instanceof Error ? err.message : 'Failed to add addon');
              }
            }}
            className="flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <input
              type="url"
              value={addonUrl}
              onChange={(e) => setAddonUrl(e.target.value)}
              placeholder="https://your-addon.example/manifest.json"
              className="neu-recessed flex-1 rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder-[#707782] focus:outline-none"
            />
            <label className="flex items-center gap-2 text-[12px] text-[#A0A5AD]">
              <input
                type="checkbox"
                checked={addonTrustedLocal}
                onChange={(e) => setAddonTrustedLocal(e.target.checked)}
                className="accent-[#A8B9D1]"
              />
              Trusted Self-Hosted
            </label>
            <button
              type="submit"
              className="neu-btn-accent rounded-[12px] px-4 py-2.5 text-[13px] font-semibold"
            >
              Add Addon
            </button>
          </form>

          {addonError && <div className="text-[12px] text-[#CE8585]">{addonError}</div>}

          {addons.length === 0 ? (
            <div className="neu-recessed rounded-[14px] p-4 text-[13px] text-[#707782]">
              No streaming addons configured. Add a compatible manifest URL above.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {addons.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#F0F1F3]">{a.name}</span>
                      <span className="neu-recessed rounded-[6px] px-2 py-0.5 text-[11px] text-[#A8B9D1]">
                        v{a.manifest.version}
                      </span>
                      {a.trustedLocal && (
                        <span className="neu-recessed rounded-[6px] px-2 py-0.5 text-[11px] text-[#D4AD76]">
                          Trusted Local
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[12px] text-[#707782]">{a.manifestUrl}</div>
                    <div className="mt-1 text-[11px] text-[#A0A5AD]">
                      Types: {a.manifest.types.join(', ')} • Resources:{' '}
                      {a.manifest.resources
                        .map((r) => (typeof r === 'string' ? r : r.name))
                        .join(', ')}
                    </div>
                    {a.lastError && (
                      <div className="mt-1 text-[11px] text-[#CE8585]">Error: {a.lastError}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api.testAddon(a.id);
                        setAddonStatusMsg(
                          res.ok
                            ? `${a.name}: Connected (${res.latencyMs}ms)`
                            : `${a.name}: ${res.error}`
                        );
                        await reloadAddons();
                      }}
                      className="neu-btn rounded-[8px] px-2.5 py-1.5 text-[12px] text-[#A0A5AD] hover:text-[#F0F1F3]"
                    >
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.refreshAddon(a.id);
                        await reloadAddons();
                        setAddonStatusMsg(`Refreshed ${a.name}`);
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#A0A5AD] hover:text-[#F0F1F3]"
                      title="Refresh Manifest"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateAddon(a.id, { enabled: !a.enabled });
                        await reloadAddons();
                      }}
                      className={`neu-btn rounded-[8px] px-2.5 py-1.5 text-[12px] ${
                        a.enabled ? 'text-[#80B89B]' : 'text-[#707782]'
                      }`}
                    >
                      {a.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.removeAddon(a.id);
                        await reloadAddons();
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#707782] hover:text-[#CE8585]"
                      title="Remove Addon"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* IPTV Playlists */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
              <Radio className="h-4 w-4" />
              IPTV Playlists (M3U / M3U8)
            </div>
            {plMsg && <span className="text-[12px] text-[#80B89B]">{plMsg}</span>}
          </div>
          <p className="text-[13px] text-[#A0A5AD]">
            Add your own authorized M3U/M3U8 playlist URL or local file path for Live TV.
          </p>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPlErr(null);
              setPlMsg(null);
              try {
                const res = await api.addIptvPlaylist({
                  name: plName || undefined,
                  sourceType: plType,
                  sourceValue: plValue,
                  epgUrl: plEpgUrl || undefined,
                  trustedLocal: plTrustedLocal,
                });
                setPlName('');
                setPlValue('');
                setPlEpgUrl('');
                setPlMsg(`Loaded ${res.playlist.channelCount} channels from ${res.playlist.name}`);
                await reloadIptv();
              } catch (err) {
                setPlErr(err instanceof Error ? err.message : 'Failed to add playlist');
              }
            }}
            className="grid grid-cols-1 gap-3 md:grid-cols-12"
          >
            <input
              type="text"
              value={plName}
              onChange={(e) => setPlName(e.target.value)}
              placeholder="Playlist name (optional)"
              className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none md:col-span-3"
            />
            <select
              value={plType}
              onChange={(e) => setPlType(e.target.value as 'url' | 'file')}
              className="neu-recessed rounded-[12px] px-3 py-2.5 text-[13px] text-[#F0F1F3] focus:outline-none md:col-span-2"
            >
              <option value="url">URL</option>
              <option value="file">Local File</option>
            </select>
            <input
              type="text"
              value={plValue}
              onChange={(e) => setPlValue(e.target.value)}
              placeholder={plType === 'url' ? 'https://example.com/playlist.m3u8' : 'D:\\Media\\channels.m3u'}
              required
              className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none md:col-span-4"
            />
            <input
              type="text"
              value={plEpgUrl}
              onChange={(e) => setPlEpgUrl(e.target.value)}
              placeholder="Optional XMLTV EPG URL"
              className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none md:col-span-3"
            />
            <label className="flex items-center gap-2 text-[12px] text-[#A0A5AD] md:col-span-6">
              <input
                type="checkbox"
                checked={plTrustedLocal}
                onChange={(e) => setPlTrustedLocal(e.target.checked)}
                className="accent-[#A8B9D1]"
              />
              Trusted Self-Hosted (allow local/LAN URLs)
            </label>
            <div className="flex justify-end md:col-span-6">
              <button type="submit" className="neu-btn-accent rounded-[12px] px-5 py-2 text-[13px] font-semibold">
                Add Playlist
              </button>
            </div>
          </form>

          {plErr && <div className="text-[12px] text-[#CE8585]">{plErr}</div>}

          {playlists.length === 0 ? (
            <div className="neu-recessed rounded-[14px] p-4 text-[13px] text-[#707782]">
              No IPTV playlists configured yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {playlists.map((pl) => (
                <div key={pl.id} className="neu-recessed flex flex-wrap items-center justify-between gap-3 rounded-[14px] p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#F0F1F3]">{pl.name}</span>
                      <span className="rounded-[6px] bg-[#23272E] px-2 py-0.5 text-[11px] text-[#A8B9D1]">
                        {pl.channelCount} channels
                      </span>
                      {pl.trustedLocal && (
                        <span className="rounded-[6px] bg-[#C8B99B]/15 px-2 py-0.5 text-[11px] text-[#C8B99B]">
                          Trusted Local
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[12px] text-[#707782]">{pl.sourceValue}</div>
                    {pl.lastError && <div className="text-[12px] text-[#CE8585]">Error: {pl.lastError}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.refreshIptvPlaylist(pl.id);
                        await reloadIptv();
                        setPlMsg(`Refreshed ${pl.name}`);
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#A0A5AD] hover:text-[#F0F1F3]"
                      title="Refresh Playlist"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.setIptvPlaylistEnabled(pl.id, !pl.enabled);
                        await reloadIptv();
                      }}
                      className={`neu-btn rounded-[8px] px-2.5 py-1.5 text-[12px] ${
                        pl.enabled ? 'text-[#80B89B]' : 'text-[#707782]'
                      }`}
                    >
                      {pl.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.removeIptvPlaylist(pl.id);
                        await reloadIptv();
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#707782] hover:text-[#CE8585]"
                      title="Remove Playlist"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* EPG Sources */}
        <section className="neu-raised space-y-4 rounded-[20px] p-6 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[13px] font-semibold uppercase tracking-[0.12em] text-[#A8B9D1]">
              <Server className="h-4 w-4" />
              EPG Sources (XMLTV)
            </div>
            {epgMsg && <span className="text-[12px] text-[#80B89B]">{epgMsg}</span>}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setEpgErr(null);
              setEpgMsg(null);
              try {
                const res = await api.addEpgSource({
                  name: epgName || undefined,
                  sourceType: epgType,
                  sourceValue: epgValue,
                  trustedLocal: epgTrustedLocal,
                });
                setEpgName('');
                setEpgValue('');
                setEpgMsg(`Loaded ${res.source.programCount} programs (${res.source.channelCount} channels)`);
                await reloadIptv();
              } catch (err) {
                setEpgErr(err instanceof Error ? err.message : 'Failed to add EPG source');
              }
            }}
            className="grid grid-cols-1 gap-3 md:grid-cols-12"
          >
            <input
              type="text"
              value={epgName}
              onChange={(e) => setEpgName(e.target.value)}
              placeholder="EPG name (optional)"
              className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none md:col-span-3"
            />
            <select
              value={epgType}
              onChange={(e) => setEpgType(e.target.value as 'url' | 'file')}
              className="neu-recessed rounded-[12px] px-3 py-2.5 text-[13px] text-[#F0F1F3] focus:outline-none md:col-span-2"
            >
              <option value="url">URL</option>
              <option value="file">Local File</option>
            </select>
            <input
              type="text"
              value={epgValue}
              onChange={(e) => setEpgValue(e.target.value)}
              placeholder={epgType === 'url' ? 'https://example.com/epg.xml' : 'D:\\Media\\epg.xml'}
              required
              className="neu-recessed rounded-[12px] px-3.5 py-2.5 text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none md:col-span-7"
            />
            <label className="flex items-center gap-2 text-[12px] text-[#A0A5AD] md:col-span-6">
              <input
                type="checkbox"
                checked={epgTrustedLocal}
                onChange={(e) => setEpgTrustedLocal(e.target.checked)}
                className="accent-[#A8B9D1]"
              />
              Trusted Self-Hosted (allow local/LAN URLs)
            </label>
            <div className="flex justify-end md:col-span-6">
              <button type="submit" className="neu-btn-accent rounded-[12px] px-5 py-2 text-[13px] font-semibold">
                Add EPG Source
              </button>
            </div>
          </form>

          {epgErr && <div className="text-[12px] text-[#CE8585]">{epgErr}</div>}

          {epgSources.length > 0 && (
            <div className="space-y-2.5">
              {epgSources.map((src) => (
                <div key={src.id} className="neu-recessed flex flex-wrap items-center justify-between gap-3 rounded-[14px] p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#F0F1F3]">{src.name}</span>
                      <span className="rounded-[6px] bg-[#23272E] px-2 py-0.5 text-[11px] text-[#A8B9D1]">
                        {src.programCount} programs
                      </span>
                    </div>
                    <div className="truncate text-[12px] text-[#707782]">{src.sourceValue}</div>
                    {src.lastError && <div className="text-[12px] text-[#CE8585]">Error: {src.lastError}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.refreshEpgSource(src.id);
                        await reloadIptv();
                        setEpgMsg(`Refreshed ${src.name}`);
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#A0A5AD] hover:text-[#F0F1F3]"
                      title="Refresh EPG"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.setEpgSourceEnabled(src.id, !src.enabled);
                        await reloadIptv();
                      }}
                      className={`neu-btn rounded-[8px] px-2.5 py-1.5 text-[12px] ${
                        src.enabled ? 'text-[#80B89B]' : 'text-[#707782]'
                      }`}
                    >
                      {src.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.removeEpgSource(src.id);
                        await reloadIptv();
                      }}
                      className="neu-btn rounded-[8px] p-1.5 text-[#707782] hover:text-[#CE8585]"
                      title="Remove EPG Source"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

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
