import {
  pgTable,
  text,
  integer,
  boolean,
  real,
  timestamp,
  bigint,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    username: text('username').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('user'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_idx').on(table.email),
    uniqueIndex('users_username_idx').on(table.username),
  ]
);

export const userPreferences = pgTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  preferredPlayer: text('preferred_player').notNull().default('internal'),
  preferredQuality: text('preferred_quality').notNull().default('auto'),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  subtitleFontSize: integer('subtitle_font_size').notNull().default(20),
  subtitleColor: text('subtitle_color').notNull().default('#FFFFFF'),
  subtitleBgOpacity: real('subtitle_bg_opacity').notNull().default(0.6),
  subtitleDelayMs: integer('subtitle_delay_ms').notNull().default(0),
  autoPlayNextEpisode: boolean('auto_play_next_episode').notNull().default(true),
  maxConcurrentDownloads: integer('max_concurrent_downloads').notNull().default(3),
  reducedMotion: boolean('reduced_motion').notNull().default(false),
  vlcExecutablePath: text('vlc_executable_path'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const genres = pgTable(
  'genres',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
  },
  (table) => [uniqueIndex('genres_slug_idx').on(table.slug)]
);

export const people = pgTable(
  'people',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    tmdbId: integer('tmdb_id'),
    imdbId: text('imdb_id'),
    profileUrl: text('profile_url'),
  },
  (table) => [index('people_name_idx').on(table.name)]
);

export const movies = pgTable(
  'movies',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    originalTitle: text('original_title'),
    category: text('category').notNull().default('movie'),
    releaseYear: integer('release_year'),
    releaseDate: text('release_date'),
    runtimeMinutes: integer('runtime_minutes'),
    rating: real('rating'),
    overview: text('overview'),
    originalLanguage: text('original_language'),
    country: text('country'),
    certification: text('certification'),
    tmdbId: integer('tmdb_id'),
    imdbId: text('imdb_id'),
    archiveId: text('archive_id'),
    posterOriginal: text('poster_original'),
    posterW500: text('poster_w500'),
    posterW342: text('poster_w342'),
    posterCached: text('poster_cached'),
    backdropOriginal: text('backdrop_original'),
    logoUrl: text('logo_url'),
    trailerUrl: text('trailer_url'),
    genresJson: jsonb('genres_json').$type<string[]>().notNull().default([]),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('movies_title_idx').on(table.title),
    index('movies_year_idx').on(table.releaseYear),
    uniqueIndex('movies_tmdb_idx').on(table.tmdbId),
    uniqueIndex('movies_archive_idx').on(table.archiveId),
  ]
);

export const tvSeries = pgTable(
  'tv_series',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    originalTitle: text('original_title'),
    category: text('category').notNull().default('series'),
    releaseYear: integer('release_year'),
    rating: real('rating'),
    overview: text('overview'),
    originalLanguage: text('original_language'),
    tmdbId: integer('tmdb_id'),
    imdbId: text('imdb_id'),
    tvmazeId: integer('tvmaze_id'),
    anilistId: integer('anilist_id'),
    posterOriginal: text('poster_original'),
    posterW500: text('poster_w500'),
    backdropOriginal: text('backdrop_original'),
    genresJson: jsonb('genres_json').$type<string[]>().notNull().default([]),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('tv_series_title_idx').on(table.title),
    uniqueIndex('tv_series_tmdb_idx').on(table.tmdbId),
    uniqueIndex('tv_series_tvmaze_idx').on(table.tvmazeId),
    uniqueIndex('tv_series_anilist_idx').on(table.anilistId),
  ]
);

export const seasons = pgTable(
  'seasons',
  {
    id: text('id').primaryKey(),
    seriesId: text('series_id')
      .notNull()
      .references(() => tvSeries.id, { onDelete: 'cascade' }),
    seasonNumber: integer('season_number').notNull(),
    title: text('title').notNull(),
    overview: text('overview'),
    posterUrl: text('poster_url'),
    airDate: text('air_date'),
  },
  (table) => [index('seasons_series_idx').on(table.seriesId)]
);

export const episodes = pgTable(
  'episodes',
  {
    id: text('id').primaryKey(),
    seriesId: text('series_id')
      .notNull()
      .references(() => tvSeries.id, { onDelete: 'cascade' }),
    seasonId: text('season_id').references(() => seasons.id, { onDelete: 'cascade' }),
    seasonNumber: integer('season_number').notNull(),
    episodeNumber: integer('episode_number').notNull(),
    title: text('title').notNull(),
    overview: text('overview'),
    airDate: text('air_date'),
    runtimeMinutes: integer('runtime_minutes'),
    stillUrl: text('still_url'),
    rating: real('rating'),
  },
  (table) => [index('episodes_series_se_idx').on(table.seriesId, table.seasonNumber, table.episodeNumber)]
);

export const mediaProviders = pgTable('media_providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(), // local | jellyfin | plex | archive | custom | official
  enabled: boolean('enabled').notNull().default(true),
  priority: integer('priority').notNull().default(50),
  baseUrl: text('base_url'),
  configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mediaSources = pgTable(
  'media_sources',
  {
    id: text('id').primaryKey(),
    mediaId: text('media_id').notNull(),
    episodeId: text('episode_id'),
    providerId: text('provider_id')
      .notNull()
      .references(() => mediaProviders.id, { onDelete: 'cascade' }),
    streamUrl: text('stream_url').notNull(),
    downloadUrl: text('download_url'),
    format: text('format').notNull(),
    resolution: text('resolution').notNull(),
    bitrateKbps: integer('bitrate_kbps'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    available: boolean('available').notNull().default(true),
    lastValidatedAt: timestamp('last_validated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('media_sources_media_idx').on(table.mediaId)]
);

export const localLibraryFolders = pgTable('local_library_folders', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  label: text('label').notNull(),
  category: text('category').notNull().default('movie'),
  lastScannedAt: timestamp('last_scanned_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mediaFiles = pgTable(
  'media_files',
  {
    id: text('id').primaryKey(),
    folderId: text('folder_id')
      .notNull()
      .references(() => localLibraryFolders.id, { onDelete: 'cascade' }),
    filePath: text('file_path').notNull(),
    fileName: text('file_name').notNull(),
    parsedTitle: text('parsed_title').notNull(),
    parsedYear: integer('parsed_year'),
    seasonNumber: integer('season_number'),
    episodeNumber: integer('episode_number'),
    category: text('category').notNull().default('movie'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull().default(0),
    durationSeconds: real('duration_seconds'),
    resolution: text('resolution'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    format: text('format').notNull().default('other'),
    matchedMediaId: text('matched_media_id'),
    posterUrl: text('poster_url'),
    probeJson: jsonb('probe_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('media_files_path_idx').on(table.filePath),
    index('media_files_title_idx').on(table.parsedTitle),
  ]
);

export const subtitles = pgTable(
  'subtitles',
  {
    id: text('id').primaryKey(),
    mediaId: text('media_id').notNull(),
    episodeId: text('episode_id'),
    language: text('language').notNull(),
    label: text('label').notNull(),
    format: text('format').notNull(),
    url: text('url').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
  },
  (table) => [index('subtitles_media_idx').on(table.mediaId)]
);

export const downloads = pgTable(
  'downloads',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    mediaId: text('media_id').notNull(),
    title: text('title').notNull(),
    posterUrl: text('poster_url'),
    quality: text('quality').notNull(),
    format: text('format').notNull(),
    sourceUrl: text('source_url').notNull(),
    destinationPath: text('destination_path').notNull(),
    totalBytes: bigint('total_bytes', { mode: 'number' }).notNull().default(0),
    downloadedBytes: bigint('downloaded_bytes', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('queued'),
    supportsResume: boolean('supports_resume').notNull().default(false),
    errorMessage: text('error_message'),
    importedToLibrary: boolean('imported_to_library').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('downloads_status_idx').on(table.status)]
);

export const downloadQueue = pgTable('download_queue', {
  id: text('id').primaryKey(),
  downloadId: text('download_id')
    .notNull()
    .references(() => downloads.id, { onDelete: 'cascade' }),
  priority: integer('priority').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const watchHistory = pgTable(
  'watch_history',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaId: text('media_id').notNull(),
    episodeId: text('episode_id'),
    title: text('title').notNull(),
    posterUrl: text('poster_url'),
    watchedAt: timestamp('watched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('watch_history_user_idx').on(table.userId, table.watchedAt)]
);

export const watchProgress = pgTable(
  'watch_progress',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaId: text('media_id').notNull(),
    episodeId: text('episode_id'),
    title: text('title').notNull(),
    posterUrl: text('poster_url'),
    backdropUrl: text('backdrop_url'),
    positionSeconds: real('position_seconds').notNull().default(0),
    durationSeconds: real('duration_seconds').notNull().default(0),
    completed: boolean('completed').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('watch_progress_user_media_idx').on(table.userId, table.mediaId, table.episodeId),
  ]
);

export const watchlist = pgTable(
  'watchlist',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaId: text('media_id').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('movie'),
    posterUrl: text('poster_url'),
    releaseYear: integer('release_year'),
    rating: real('rating'),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('watchlist_user_media_idx').on(table.userId, table.mediaId)]
);

export const playbackSessions = pgTable('playback_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  mediaId: text('media_id').notNull(),
  sourceId: text('source_id').notNull(),
  playerType: text('player_type').notNull().default('internal'),
  quality: text('quality').notNull().default('auto'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
});

// -------------------- IPTV & EPG --------------------

export const iptvPlaylists = pgTable('iptv_playlists', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  sourceType: text('source_type').notNull().default('url'), // 'url' | 'file'
  sourceValue: text('source_value').notNull(),
  authHeadersJson: jsonb('auth_headers_json').$type<Record<string, string>>(),
  epgUrl: text('epg_url'),
  trustedLocal: boolean('trusted_local').notNull().default(false),
  enabled: boolean('enabled').notNull().default(true),
  channelCount: integer('channel_count').notNull().default(0),
  lastRefreshedAt: timestamp('last_refreshed_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const iptvChannels = pgTable(
  'iptv_channels',
  {
    id: text('id').primaryKey(),
    playlistId: text('playlist_id')
      .notNull()
      .references(() => iptvPlaylists.id, { onDelete: 'cascade' }),
    tvgId: text('tvg_id'),
    tvgName: text('tvg_name'),
    name: text('name').notNull(),
    logoUrl: text('logo_url'),
    groupTitle: text('group_title').notNull().default('Uncategorized'),
    language: text('language'),
    country: text('country'),
    streamUrl: text('stream_url').notNull(),
    catchupMode: text('catchup_mode'),
    catchupSource: text('catchup_source'),
    catchupDays: integer('catchup_days'),
    isFavorite: boolean('is_favorite').notNull().default(false),
    lastWatchedAt: timestamp('last_watched_at', { withTimezone: true }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('iptv_channels_playlist_idx').on(table.playlistId),
    index('iptv_channels_group_idx').on(table.groupTitle),
    index('iptv_channels_tvg_idx').on(table.tvgId),
    index('iptv_channels_name_idx').on(table.name),
  ]
);

export const epgSources = pgTable('epg_sources', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  sourceType: text('source_type').notNull().default('url'), // 'url' | 'file'
  sourceValue: text('source_value').notNull(),
  trustedLocal: boolean('trusted_local').notNull().default(false),
  enabled: boolean('enabled').notNull().default(true),
  channelCount: integer('channel_count').notNull().default(0),
  programCount: integer('program_count').notNull().default(0),
  lastRefreshedAt: timestamp('last_refreshed_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const epgPrograms = pgTable(
  'epg_programs',
  {
    id: text('id').primaryKey(),
    epgSourceId: text('epg_source_id')
      .notNull()
      .references(() => epgSources.id, { onDelete: 'cascade' }),
    channelId: text('channel_id').notNull(),
    channelName: text('channel_name'),
    title: text('title').notNull(),
    description: text('description'),
    category: text('category'),
    startTime: timestamp('start_time', { withTimezone: true }).notNull(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('epg_programs_source_idx').on(table.epgSourceId),
    index('epg_programs_channel_time_idx').on(table.channelId, table.startTime, table.endTime),
  ]
);
