import type {
  DownloadJob,
  EpgProgramDto,
  EpgSourceDto,
  IptvChannelDto,
  IptvPlaylistDto,
  LocalLibraryFolder,
  LocalMediaFile,
  MediaDetail,
  MediaSummary,
  PlayableSource,
  SearchFilters,
  SourceResolutionResult,
  UserPreferences,
  VlcStatus,
  WatchProgressItem,
} from '@happy-happy/shared';

function resolveApiBase(): string {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const queryBase = params.get('apiBase');
    if (queryBase && queryBase.startsWith('http://127.0.0.1:')) {
      return queryBase;
    }
    const injected = (window as unknown as { __HH_API_BASE__?: string }).__HH_API_BASE__;
    if (injected) return injected;
  }
  return import.meta.env.VITE_API_URL || '';
}

const API_BASE = resolveApiBase();

function getAuthHeader(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('hh_token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...getAuthHeader(),
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) msg = errJson.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  getHealth: () =>
    request<{
      status: string;
      appName: string;
      dbMode: string;
      tmdbConfigured: boolean;
      ffmpeg: { ffmpeg: boolean; ffprobe: boolean };
      vlc: VlcStatus;
    }>('/api/health'),

  getHomeFeeds: () =>
    request<{
      featured: MediaSummary[];
      trendingMovies: MediaSummary[];
      popularSeries: MediaSummary[];
      trendingAnime: MediaSummary[];
      publicDomainClassics: MediaSummary[];
      topRated: MediaSummary[];
      genreCollections: Array<{ genre: string; items: MediaSummary[] }>;
    }>('/api/discover/home'),

  search: (filters: SearchFilters, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (filters.query) params.set('q', filters.query);
    if (filters.category) params.set('category', filters.category);
    if (filters.genre) params.set('genre', filters.genre);
    if (filters.yearFrom) params.set('yearFrom', String(filters.yearFrom));
    if (filters.yearTo) params.set('yearTo', String(filters.yearTo));
    if (filters.language) params.set('language', filters.language);
    if (filters.resolution) params.set('resolution', filters.resolution);
    if (filters.sortBy) params.set('sortBy', filters.sortBy);
    if (filters.page) params.set('page', String(filters.page));
    if (filters.limit) params.set('limit', String(filters.limit));
    return request<{
      items: MediaSummary[];
      total: number;
      page: number;
      limit: number;
      hasMore: boolean;
      telemetry?: {
        providerFailures?: Array<{ provider: string; error: string }>;
      };
    }>(`/api/search?${params.toString()}`, { signal });
  },

  getMediaDetail: (id: string) =>
    request<MediaDetail>(`/api/media/${encodeURIComponent(id)}`),

  resolveSources: (mediaId: string, season?: number, episode?: number) => {
    const params = new URLSearchParams();
    if (season !== undefined) params.set('season', String(season));
    if (episode !== undefined) params.set('episode', String(episode));
    const qs = params.toString();
    return request<SourceResolutionResult>(
      `/api/sources/${encodeURIComponent(mediaId)}${qs ? `?${qs}` : ''}`
    );
  },

  getProviders: () =>
    request<{
      providers: Array<{ id: string; name: string; type: string; enabled: boolean; priority: number }>;
    }>('/api/providers'),

  setProviderEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  getAddons: () =>
    request<{
      addons: Array<{
        id: string;
        name: string;
        manifestUrl: string;
        enabled: boolean;
        priority: number;
        trustedLocal: boolean;
        hasAuth: boolean;
        manifest: { version: string; types: string[]; resources: Array<string | { name: string }> };
        lastCheckedAt?: string;
        lastError?: string;
      }>;
    }>('/api/addons'),

  addAddon: (manifestUrl: string, trustedLocal = false) =>
    request<{ addon: unknown }>('/api/addons', {
      method: 'POST',
      body: JSON.stringify({ manifestUrl, trustedLocal }),
    }),

  updateAddon: (id: string, patch: { enabled?: boolean; priority?: number }) =>
    request<{ ok: boolean }>(`/api/addons/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  refreshAddon: (id: string) =>
    request<{ addon: unknown }>(`/api/addons/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
    }),

  testAddon: (id: string) =>
    request<{ ok: boolean; latencyMs: number; error?: string }>(
      `/api/addons/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),

  removeAddon: (id: string) =>
    request<{ ok: boolean }>(`/api/addons/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getWatchlist: () => request<{ items: MediaSummary[] }>('/api/watchlist'),

  addToWatchlist: (item: MediaSummary) =>
    request<{ ok: boolean }>('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({
        id: item.id,
        title: item.title,
        category: item.category,
        posterUrl: item.artwork.posterOriginal || item.artwork.posterW500,
        releaseYear: item.releaseYear,
        rating: item.rating,
      }),
    }),

  removeFromWatchlist: (mediaId: string) =>
    request<{ ok: boolean }>(`/api/watchlist/${encodeURIComponent(mediaId)}`, {
      method: 'DELETE',
    }),

  getContinueWatching: () => request<{ items: WatchProgressItem[] }>('/api/progress'),

  getMediaProgress: (mediaId: string, episodeId?: string) =>
    request<{ progress: WatchProgressItem | null }>(
      `/api/progress/${encodeURIComponent(mediaId)}${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ''}`
    ),

  saveProgress: (payload: {
    mediaId: string;
    episodeId?: string;
    title: string;
    posterUrl?: string;
    backdropUrl?: string;
    positionSeconds: number;
    durationSeconds: number;
  }) =>
    request<{ progress: WatchProgressItem }>('/api/progress', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHistory: () =>
    request<{
      items: Array<{
        id: string;
        mediaId: string;
        episodeId?: string;
        title: string;
        posterUrl?: string;
        watchedAt: string;
      }>;
    }>('/api/history'),

  getDownloads: () => request<{ downloads: DownloadJob[] }>('/api/downloads'),

  enqueueDownload: (payload: {
    mediaId: string;
    title: string;
    posterUrl?: string;
    quality: string;
    format: string;
    sourceUrl: string;
  }) =>
    request<{ download: DownloadJob }>('/api/downloads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  pauseDownload: (id: string) =>
    request<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(id)}/pause`, { method: 'POST' }),

  resumeDownload: (id: string) =>
    request<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(id)}/resume`, { method: 'POST' }),

  cancelDownload: (id: string) =>
    request<{ ok: boolean }>(`/api/downloads/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),

  getLibraryFolders: () =>
    request<{
      folders: LocalLibraryFolder[];
      stats: { totalBytes: number; fileCount: number };
    }>('/api/library/folders'),

  addLibraryFolder: (path: string, label?: string, category = 'movie') =>
    request<{ folder: LocalLibraryFolder }>('/api/library/folders', {
      method: 'POST',
      body: JSON.stringify({ path, label, category }),
    }),

  scanLibraryFolder: (id: string) =>
    request<{ added: number; skipped: number }>(`/api/library/folders/${encodeURIComponent(id)}/scan`, {
      method: 'POST',
    }),

  removeLibraryFolder: (id: string) =>
    request<{ ok: boolean }>(`/api/library/folders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getLibraryFiles: () => request<{ files: LocalMediaFile[] }>('/api/library/files'),

  getVlcStatus: () => request<VlcStatus>('/api/vlc/status'),

  getSearchDiagnostics: () =>
    request<{
      metrics: Array<{
        requestId: string;
        query: string;
        cacheStatus: string;
        totalDurationMs: number;
        resultCount: number;
        dedupedCount: number;
        providerTimings: Array<{ provider: string; durationMs: number; count: number; error?: string }>;
        timestamp: string;
      }>;
    }>('/api/diagnostics/search'),

  launchVlc: (target: string, startSeconds?: number, title?: string) =>
    request<{ launched: boolean; executablePath: string }>('/api/vlc/launch', {
      method: 'POST',
      body: JSON.stringify({ target, startSeconds, title }),
    }),

  getPreferences: () => request<{ preferences: UserPreferences }>('/api/preferences'),

  updatePreferences: (patch: Partial<UserPreferences>) =>
    request<{ preferences: UserPreferences }>('/api/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  login: (identifier: string, password: string) =>
    request<{ user: { id: string; email: string; username: string }; token: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      }
    ),

  register: (email: string, username: string, password: string) =>
    request<{ user: { id: string; email: string; username: string }; token: string }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ email, username, password }),
      }
    ),

  // -------------------- IPTV & EPG --------------------
  getIptvPlaylists: () => request<{ playlists: IptvPlaylistDto[] }>('/api/iptv/playlists'),

  addIptvPlaylist: (payload: {
    name?: string;
    sourceType: 'url' | 'file';
    sourceValue: string;
    epgUrl?: string;
    trustedLocal?: boolean;
    authHeaders?: Record<string, string>;
  }) =>
    request<{ playlist: IptvPlaylistDto }>('/api/iptv/playlists', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  refreshIptvPlaylist: (id: string) =>
    request<{ playlist: IptvPlaylistDto }>(`/api/iptv/playlists/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
    }),

  setIptvPlaylistEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`/api/iptv/playlists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  removeIptvPlaylist: (id: string) =>
    request<{ ok: boolean }>(`/api/iptv/playlists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getEpgSources: () => request<{ sources: EpgSourceDto[] }>('/api/iptv/epg'),

  addEpgSource: (payload: {
    name?: string;
    sourceType: 'url' | 'file';
    sourceValue: string;
    trustedLocal?: boolean;
  }) =>
    request<{ source: EpgSourceDto }>('/api/iptv/epg', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  refreshEpgSource: (id: string) =>
    request<{ source: EpgSourceDto }>(`/api/iptv/epg/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
    }),

  setEpgSourceEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`/api/iptv/epg/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  removeEpgSource: (id: string) =>
    request<{ ok: boolean }>(`/api/iptv/epg/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getIptvGroups: () =>
    request<{ groups: Array<{ name: string; count: number }> }>('/api/iptv/groups'),

  getIptvChannels: (
    opts: {
      group?: string;
      search?: string;
      favoritesOnly?: boolean;
      recentOnly?: boolean;
      playlistId?: string;
      page?: number;
      limit?: number;
    } = {},
    signal?: AbortSignal
  ) => {
    const params = new URLSearchParams();
    if (opts.group) params.set('group', opts.group);
    if (opts.search) params.set('search', opts.search);
    if (opts.favoritesOnly) params.set('favoritesOnly', 'true');
    if (opts.recentOnly) params.set('recentOnly', 'true');
    if (opts.playlistId) params.set('playlistId', opts.playlistId);
    if (opts.page) params.set('page', String(opts.page));
    if (opts.limit) params.set('limit', String(opts.limit));
    return request<{ items: IptvChannelDto[]; total: number; page: number; limit: number }>(
      `/api/iptv/channels?${params.toString()}`,
      { signal }
    );
  },

  getChannelEpg: (id: string) =>
    request<{ channel: IptvChannelDto; schedule: EpgProgramDto[] }>(
      `/api/iptv/channels/${encodeURIComponent(id)}/epg`
    ),

  toggleChannelFavorite: (id: string) =>
    request<{ isFavorite: boolean }>(`/api/iptv/channels/${encodeURIComponent(id)}/favorite`, {
      method: 'POST',
    }),

  playIptvChannel: (id: string) =>
    request<{ channel: IptvChannelDto; source: PlayableSource }>(
      `/api/iptv/channels/${encodeURIComponent(id)}/play`,
      { method: 'POST' }
    ),

  // -------------------- Streaming Engine Sessions & Health --------------------
  createStreamingSession: (payload: {
    mediaId: string;
    episodeId?: string;
    title: string;
    providerId: string;
    providerName: string;
    variantId: string;
    format: string;
    resolution: string;
    streamUrl: string;
    subtitles?: Array<{ id: string; language: string; label: string; format: string; url: string }>;
  }) =>
    request<{
      session: {
        id: string;
        mode: 'native' | 'embed';
        playbackUrl: string;
        subtitles: Array<{ id: string; language: string; label: string; format: 'srt' | 'vtt' | 'ass'; url: string }>;
        expiresAt: string;
      };
    }>('/api/streaming/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  endStreamingSession: (id: string) =>
    request<{ ok: boolean }>(`/api/streaming/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getStreamingHealth: () =>
    request<{
      providers: Array<{
        providerId: string;
        providerName: string;
        enabled: boolean;
        healthy: boolean;
        lastLatencyMs?: number;
        consecutiveFailures: number;
        lastError?: string;
      }>;
      activeSessions: number;
    }>('/api/streaming/health'),

  getStreambertSubtitles: (params: {
    tmdbId?: string;
    imdbId?: string;
    mediaType: 'movie' | 'tv';
    season?: number;
    episode?: number;
    language?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.tmdbId) qs.set('tmdbId', params.tmdbId);
    if (params.imdbId) qs.set('imdbId', params.imdbId);
    qs.set('mediaType', params.mediaType);
    if (params.season !== undefined) qs.set('season', String(params.season));
    if (params.episode !== undefined) qs.set('episode', String(params.episode));
    if (params.language) qs.set('language', params.language);
    return request<{
      tracks: Array<{
        id: string;
        language: string;
        label: string;
        format: 'srt' | 'vtt' | 'ass';
        url: string;
      }>;
    }>(`/api/streambert/subtitles?${qs.toString()}`);
  },
};
