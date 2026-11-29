import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Play,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Star,
  Tv,
} from 'lucide-react';
import type { EpgProgramDto, IptvChannelDto, PlayableSource } from '@happy-happy/shared';
import { api } from '../api/client.js';
import { CustomPlayer } from '../components/CustomPlayer.js';

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function LiveTvPage() {
  const [groups, setGroups] = useState<Array<{ name: string; count: number }>>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [filterMode, setFilterMode] = useState<'all' | 'favorites' | 'recent'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [channels, setChannels] = useState<IptvChannelDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedChannel, setSelectedChannel] = useState<IptvChannelDto | null>(null);
  const [schedule, setSchedule] = useState<EpgProgramDto[]>([]);
  const [loadingEpg, setLoadingEpg] = useState(false);

  const [activePlayer, setActivePlayer] = useState<{
    channel: IptvChannelDto;
    source: PlayableSource;
  } | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const LIMIT = 50;

  const loadGroups = useCallback(async () => {
    try {
      const res = await api.getIptvGroups();
      setGroups(res.groups);
    } catch {
      setGroups([]);
    }
  }, []);

  const loadChannels = useCallback(async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await api.getIptvChannels(
        {
          group: filterMode === 'all' ? selectedGroup : undefined,
          search: search.trim() || undefined,
          favoritesOnly: filterMode === 'favorites',
          recentOnly: filterMode === 'recent',
          page,
          limit: LIMIT,
        },
        ctrl.signal
      );
      setChannels(res.items);
      setTotal(res.total);
      if (res.items.length > 0 && !selectedChannel) {
        setSelectedChannel(res.items[0]!);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setChannels([]);
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [filterMode, selectedGroup, search, page, selectedChannel]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    void loadChannels();
    return () => abortRef.current?.abort();
  }, [loadChannels]);

  useEffect(() => {
    if (!selectedChannel) {
      setSchedule([]);
      return;
    }
    let active = true;
    setLoadingEpg(true);
    api
      .getChannelEpg(selectedChannel.id)
      .then((res) => {
        if (active) setSchedule(res.schedule);
      })
      .catch(() => {
        if (active) setSchedule([]);
      })
      .finally(() => {
        if (active) setLoadingEpg(false);
      });
    return () => {
      active = false;
    };
  }, [selectedChannel]);

  const handlePlayChannel = async (ch: IptvChannelDto) => {
    setSelectedChannel(ch);
    setPlayError(null);
    try {
      const { channel, source } = await api.playIptvChannel(ch.id);
      setActivePlayer({ channel, source });
      setChannels((prev) =>
        prev.map((item) => (item.id === channel.id ? { ...item, lastWatchedAt: new Date().toISOString() } : item))
      );
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : 'Unable to start channel stream');
    }
  };

  const handleToggleFavorite = async (ch: IptvChannelDto) => {
    try {
      const { isFavorite } = await api.toggleChannelFavorite(ch.id);
      setChannels((prev) =>
        prev.map((item) => (item.id === ch.id ? { ...item, isFavorite } : item))
      );
      if (selectedChannel?.id === ch.id) {
        setSelectedChannel((prev) => (prev ? { ...prev, isFavorite } : prev));
      }
    } catch {
      // ignore
    }
  };

  const handleRefreshPlaylists = async () => {
    setRefreshing(true);
    try {
      const { playlists } = await api.getIptvPlaylists();
      for (const pl of playlists) {
        if (pl.enabled) {
          await api.refreshIptvPlaylist(pl.id).catch(() => {});
        }
      }
      await loadGroups();
      await loadChannels();
    } finally {
      setRefreshing(false);
    }
  };

  const switchChannelByOffset = (offset: number) => {
    if (!activePlayer || channels.length === 0) return;
    const idx = channels.findIndex((c) => c.id === activePlayer.channel.id);
    if (idx < 0) return;
    const nextIdx = (idx + offset + channels.length) % channels.length;
    void handlePlayChannel(channels[nextIdx]!);
  };

  const totalPages = Math.max(1, Math.ceil(total / LIMIT));
  const nowMs = Date.now();

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="neu-raised flex h-11 w-11 items-center justify-center rounded-[14px] text-[#A8B9D1]">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[26px] font-bold tracking-tight text-[#F0F1F3]">Live TV</h1>
            <p className="text-[13px] text-[#A0A5AD]">
              {total > 0
                ? `${total} channels loaded • EPG program guide`
                : 'Stream authorized IPTV playlists with XMLTV program guide'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => void handleRefreshPlaylists()}
            disabled={refreshing}
            className="neu-btn flex items-center gap-2 rounded-[12px] px-4 py-2 text-[13px] font-medium text-[#F0F1F3]"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Playlists
          </button>
          <Link
            to="/settings"
            className="neu-btn flex items-center gap-2 rounded-[12px] px-4 py-2 text-[13px] font-medium text-[#A8B9D1]"
          >
            <Settings className="h-4 w-4" />
            Manage IPTV & EPG
          </Link>
        </div>
      </div>

      {playError && (
        <div className="neu-recessed rounded-[16px] p-4 text-[13px] text-[#CE8585]">
          {playError}
        </div>
      )}

      {/* Shared CustomPlayer for Active Live Channel */}
      {activePlayer && (
        <div className="space-y-2">
          <CustomPlayer
            title={activePlayer.channel.name}
            source={activePlayer.source}
            channelLogoUrl={activePlayer.channel.logoUrl}
            subtitleText={
              activePlayer.channel.currentProgram
                ? `Now: ${activePlayer.channel.currentProgram.title}${
                    activePlayer.channel.nextProgram
                      ? ` • Next: ${activePlayer.channel.nextProgram.title}`
                      : ''
                  }`
                : activePlayer.channel.groupTitle
            }
            onPreviousEpisode={channels.length > 1 ? () => switchChannelByOffset(-1) : undefined}
            onNextEpisode={channels.length > 1 ? () => switchChannelByOffset(1) : undefined}
            onOpenVlc={() =>
              void api.launchVlc(activePlayer.channel.streamUrl, 0, activePlayer.channel.name)
            }
            onClose={() => setActivePlayer(null)}
          />
        </div>
      )}

      {/* Three-Panel IPTV Workspace */}
      {total === 0 && !loading && groups.length === 0 ? (
        <div className="neu-raised rounded-[20px] p-10 text-center space-y-3">
          <Tv className="mx-auto h-10 w-10 text-[#A8B9D1]" />
          <h2 className="text-[18px] font-semibold text-[#F0F1F3]">No IPTV Playlists Configured</h2>
          <p className="mx-auto max-w-md text-[13px] text-[#A0A5AD]">
            Add your own M3U/M3U8 playlist URL or local file and optional XMLTV EPG source in
            Settings to start watching Live TV.
          </p>
          <div className="pt-2">
            <Link
              to="/settings"
              className="neu-btn-accent inline-flex items-center gap-2 rounded-[12px] px-5 py-2.5 text-[13px] font-semibold"
            >
              <Settings className="h-4 w-4" />
              Configure IPTV in Settings
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Panel: Search, Quick Filters & Channel Groups */}
          <aside className="space-y-4 lg:col-span-3">
            <div className="neu-raised rounded-[20px] p-4 space-y-4">
              <div className="neu-recessed flex items-center gap-2 rounded-[12px] px-3 py-2">
                <Search className="h-4 w-4 text-[#707782]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search channels..."
                  className="w-full bg-transparent text-[13px] text-[#F0F1F3] placeholder:text-[#707782] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="px-2 text-[11px] font-semibold tracking-wider text-[#707782] uppercase">
                  Quick Views
                </div>
                {(
                  [
                    { id: 'all', label: 'All Channels', icon: Tv },
                    { id: 'favorites', label: 'Favorites', icon: Star },
                    { id: 'recent', label: 'Recently Watched', icon: Clock },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = filterMode === item.id && (item.id !== 'all' || selectedGroup === 'ALL');
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setFilterMode(item.id);
                        if (item.id === 'all') setSelectedGroup('ALL');
                        setPage(1);
                      }}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13px] font-medium transition-colors ${
                        active
                          ? 'neu-pressed text-[#F0F1F3]'
                          : 'text-[#A0A5AD] hover:bg-[#23272E] hover:text-[#F0F1F3]'
                      }`}
                    >
                      <Icon className="h-4 w-4 text-[#A8B9D1]" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <div className="px-2 text-[11px] font-semibold tracking-wider text-[#707782] uppercase">
                  Channel Groups
                </div>
                <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
                  {groups.map((grp) => {
                    const active = filterMode === 'all' && selectedGroup === grp.name;
                    return (
                      <button
                        key={grp.name}
                        onClick={() => {
                          setFilterMode('all');
                          setSelectedGroup(grp.name);
                          setPage(1);
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between rounded-[10px] px-3 py-2 text-[13px] transition-colors ${
                          active
                            ? 'neu-pressed font-semibold text-[#F0F1F3]'
                            : 'text-[#A0A5AD] hover:bg-[#23272E] hover:text-[#F0F1F3]'
                        }`}
                      >
                        <span className="truncate">{grp.name}</span>
                        <span className="text-[11px] text-[#707782]">{grp.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </aside>

          {/* Center Panel: Paginated Channel List */}
          <section className="space-y-3 lg:col-span-5">
            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="neu-raised h-20 animate-pulse rounded-[16px]" />
                ))}
              </div>
            ) : channels.length === 0 ? (
              <div className="neu-raised rounded-[20px] p-8 text-center text-[13px] text-[#A0A5AD]">
                No channels match the current filter.
              </div>
            ) : (
              <>
                <div className="space-y-2.5">
                  {channels.map((ch) => {
                    const isPlaying = activePlayer?.channel.id === ch.id;
                    const isSelected = selectedChannel?.id === ch.id;
                    return (
                      <div
                        key={ch.id}
                        onClick={() => setSelectedChannel(ch)}
                        className={`flex cursor-pointer items-center gap-3.5 rounded-[16px] p-3.5 transition-all ${
                          isPlaying
                            ? 'neu-pressed ring-1 ring-[#CE8585]/50'
                            : isSelected
                              ? 'neu-pressed ring-1 ring-[#A8B9D1]/40'
                              : 'neu-raised hover:bg-[#23272E]'
                        }`}
                      >
                        <div className="neu-recessed flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-[#14161A]">
                          {ch.logoUrl ? (
                            <img
                              src={ch.logoUrl}
                              alt={ch.name}
                              className="h-full w-full object-contain p-1"
                              loading="lazy"
                            />
                          ) : (
                            <Tv className="h-5 w-5 text-[#707782]" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[14px] font-semibold text-[#F0F1F3]">
                              {ch.name}
                            </span>
                            {isPlaying && (
                              <span className="rounded-[5px] bg-[#CE8585]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#CE8585]">
                                LIVE
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[12px] text-[#A8B9D1]">
                            {ch.currentProgram
                              ? `Now: ${ch.currentProgram.title}`
                              : ch.groupTitle}
                          </div>
                          {ch.nextProgram && (
                            <div className="truncate text-[11px] text-[#707782]">
                              Next: {formatClock(ch.nextProgram.startTime)} — {ch.nextProgram.title}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleFavorite(ch);
                            }}
                            title={ch.isFavorite ? 'Remove favorite' : 'Add favorite'}
                            className="neu-btn rounded-[9px] p-2 text-[#A0A5AD] hover:text-[#C8B99B]"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                ch.isFavorite ? 'fill-[#C8B99B] text-[#C8B99B]' : ''
                              }`}
                            />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void handlePlayChannel(ch);
                            }}
                            title="Watch Channel"
                            className="neu-btn-accent flex items-center gap-1 rounded-[9px] px-3 py-2 text-[12px] font-semibold"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            Watch
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between pt-2 text-[12px] text-[#A0A5AD]">
                    <span>
                      Page {page} of {totalPages} ({total} channels)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="neu-btn rounded-[8px] p-1.5 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="neu-btn rounded-[8px] p-1.5 disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Right Panel: EPG Timeline & Program Details */}
          <aside className="lg:col-span-4">
            <div className="neu-raised sticky top-24 rounded-[20px] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[15px] font-semibold text-[#F0F1F3]">
                  <Calendar className="h-4 w-4 text-[#A8B9D1]" />
                  <span>Program Guide (EPG)</span>
                </div>
                {selectedChannel && (
                  <span className="truncate text-[12px] text-[#707782]">
                    {selectedChannel.name}
                  </span>
                )}
              </div>

              {!selectedChannel ? (
                <p className="text-[13px] text-[#707782]">
                  Select a channel to view its program schedule.
                </p>
              ) : loadingEpg ? (
                <div className="neu-recessed h-32 animate-pulse rounded-[14px]" />
              ) : schedule.length === 0 ? (
                <div className="neu-recessed rounded-[14px] p-4 text-[13px] text-[#A0A5AD]">
                  No EPG schedule matched for <span className="text-[#F0F1F3]">{selectedChannel.name}</span>.
                  Add an XMLTV EPG source in Settings to see live program listings.
                </div>
              ) : (
                <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                  {schedule.map((prog) => {
                    const st = new Date(prog.startTime).getTime();
                    const et = new Date(prog.endTime).getTime();
                    const isNow = st <= nowMs && et > nowMs;
                    return (
                      <div
                        key={prog.id}
                        className={`rounded-[14px] p-3.5 ${
                          isNow
                            ? 'neu-pressed ring-1 ring-[#A8B9D1]/40'
                            : 'neu-recessed'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                          <span className="text-[#A8B9D1]">
                            {formatClock(prog.startTime)} – {formatClock(prog.endTime)}
                          </span>
                          {isNow && (
                            <span className="rounded-[5px] bg-[#80B89B]/20 px-1.5 py-0.5 text-[10px] text-[#80B89B]">
                              NOW
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-[14px] font-semibold text-[#F0F1F3]">
                          {prog.title}
                        </div>
                        {prog.category && (
                          <div className="mt-0.5 text-[11px] text-[#C8B99B]">{prog.category}</div>
                        )}
                        {prog.description && (
                          <p className="mt-1.5 line-clamp-3 text-[12px] text-[#A0A5AD]">
                            {prog.description}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
