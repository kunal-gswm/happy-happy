export interface SqlExecutor {
  execute(sql: string): Promise<unknown>;
}

const MIGRATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users(email);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users(username);`,

  `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    preferred_player TEXT NOT NULL DEFAULT 'internal',
    preferred_quality TEXT NOT NULL DEFAULT 'auto',
    preferred_language TEXT NOT NULL DEFAULT 'en',
    subtitle_font_size INTEGER NOT NULL DEFAULT 20,
    subtitle_color TEXT NOT NULL DEFAULT '#FFFFFF',
    subtitle_bg_opacity REAL NOT NULL DEFAULT 0.6,
    subtitle_delay_ms INTEGER NOT NULL DEFAULT 0,
    auto_play_next_episode BOOLEAN NOT NULL DEFAULT TRUE,
    max_concurrent_downloads INTEGER NOT NULL DEFAULT 3,
    reduced_motion BOOLEAN NOT NULL DEFAULT FALSE,
    vlc_executable_path TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS genres (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS genres_slug_idx ON genres(slug);`,

  `CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tmdb_id INTEGER,
    imdb_id TEXT,
    profile_url TEXT
  );`,
  `CREATE INDEX IF NOT EXISTS people_name_idx ON people(name);`,

  `CREATE TABLE IF NOT EXISTS movies (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    original_title TEXT,
    category TEXT NOT NULL DEFAULT 'movie',
    release_year INTEGER,
    release_date TEXT,
    runtime_minutes INTEGER,
    rating REAL,
    overview TEXT,
    original_language TEXT,
    country TEXT,
    certification TEXT,
    tmdb_id INTEGER,
    imdb_id TEXT,
    archive_id TEXT,
    poster_original TEXT,
    poster_w500 TEXT,
    poster_w342 TEXT,
    poster_cached TEXT,
    backdrop_original TEXT,
    logo_url TEXT,
    trailer_url TEXT,
    genres_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS movies_title_idx ON movies(title);`,
  `CREATE INDEX IF NOT EXISTS movies_year_idx ON movies(release_year);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS movies_tmdb_idx ON movies(tmdb_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS movies_archive_idx ON movies(archive_id);`,

  `CREATE TABLE IF NOT EXISTS tv_series (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    original_title TEXT,
    category TEXT NOT NULL DEFAULT 'series',
    release_year INTEGER,
    rating REAL,
    overview TEXT,
    original_language TEXT,
    tmdb_id INTEGER,
    imdb_id TEXT,
    tvmaze_id INTEGER,
    anilist_id INTEGER,
    poster_original TEXT,
    poster_w500 TEXT,
    backdrop_original TEXT,
    genres_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS tv_series_title_idx ON tv_series(title);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tv_series_tmdb_idx ON tv_series(tmdb_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tv_series_tvmaze_idx ON tv_series(tvmaze_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tv_series_anilist_idx ON tv_series(anilist_id);`,

  `CREATE TABLE IF NOT EXISTS seasons (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL REFERENCES tv_series(id) ON DELETE CASCADE,
    season_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    overview TEXT,
    poster_url TEXT,
    air_date TEXT
  );`,
  `CREATE INDEX IF NOT EXISTS seasons_series_idx ON seasons(series_id);`,

  `CREATE TABLE IF NOT EXISTS episodes (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL REFERENCES tv_series(id) ON DELETE CASCADE,
    season_id TEXT REFERENCES seasons(id) ON DELETE CASCADE,
    season_number INTEGER NOT NULL,
    episode_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    overview TEXT,
    air_date TEXT,
    runtime_minutes INTEGER,
    still_url TEXT,
    rating REAL
  );`,
  `CREATE INDEX IF NOT EXISTS episodes_series_se_idx ON episodes(series_id, season_number, episode_number);`,

  `CREATE TABLE IF NOT EXISTS media_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    priority INTEGER NOT NULL DEFAULT 50,
    base_url TEXT,
    config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS media_sources (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL,
    episode_id TEXT,
    provider_id TEXT NOT NULL REFERENCES media_providers(id) ON DELETE CASCADE,
    stream_url TEXT NOT NULL,
    download_url TEXT,
    format TEXT NOT NULL,
    resolution TEXT NOT NULL,
    bitrate_kbps INTEGER,
    video_codec TEXT,
    audio_codec TEXT,
    available BOOLEAN NOT NULL DEFAULT TRUE,
    last_validated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS media_sources_media_idx ON media_sources(media_id);`,

  `CREATE TABLE IF NOT EXISTS local_library_folders (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    label TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'movie',
    last_scanned_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL REFERENCES local_library_folders(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    file_name TEXT NOT NULL,
    parsed_title TEXT NOT NULL,
    parsed_year INTEGER,
    season_number INTEGER,
    episode_number INTEGER,
    category TEXT NOT NULL DEFAULT 'movie',
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    duration_seconds REAL,
    resolution TEXT,
    video_codec TEXT,
    audio_codec TEXT,
    format TEXT NOT NULL DEFAULT 'other',
    matched_media_id TEXT,
    poster_url TEXT,
    probe_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS media_files_path_idx ON media_files(file_path);`,
  `CREATE INDEX IF NOT EXISTS media_files_title_idx ON media_files(parsed_title);`,

  `CREATE TABLE IF NOT EXISTS subtitles (
    id TEXT PRIMARY KEY,
    media_id TEXT NOT NULL,
    episode_id TEXT,
    language TEXT NOT NULL,
    label TEXT NOT NULL,
    format TEXT NOT NULL,
    url TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE
  );`,
  `CREATE INDEX IF NOT EXISTS subtitles_media_idx ON subtitles(media_id);`,

  `CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    media_id TEXT NOT NULL,
    title TEXT NOT NULL,
    poster_url TEXT,
    quality TEXT NOT NULL,
    format TEXT NOT NULL,
    source_url TEXT NOT NULL,
    destination_path TEXT NOT NULL,
    total_bytes BIGINT NOT NULL DEFAULT 0,
    downloaded_bytes BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    supports_resume BOOLEAN NOT NULL DEFAULT FALSE,
    error_message TEXT,
    imported_to_library BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS downloads_status_idx ON downloads(status);`,

  `CREATE TABLE IF NOT EXISTS download_queue (
    id TEXT PRIMARY KEY,
    download_id TEXT NOT NULL REFERENCES downloads(id) ON DELETE CASCADE,
    priority INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS watch_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_id TEXT NOT NULL,
    episode_id TEXT,
    title TEXT NOT NULL,
    poster_url TEXT,
    watched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS watch_history_user_idx ON watch_history(user_id, watched_at);`,

  `CREATE TABLE IF NOT EXISTS watch_progress (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_id TEXT NOT NULL,
    episode_id TEXT,
    title TEXT NOT NULL,
    poster_url TEXT,
    backdrop_url TEXT,
    position_seconds REAL NOT NULL DEFAULT 0,
    duration_seconds REAL NOT NULL DEFAULT 0,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS watch_progress_user_media_idx ON watch_progress(user_id, media_id, episode_id);`,

  `CREATE TABLE IF NOT EXISTS watchlist (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_id TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'movie',
    poster_url TEXT,
    release_year INTEGER,
    rating REAL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS watchlist_user_media_idx ON watchlist(user_id, media_id);`,

  `CREATE TABLE IF NOT EXISTS playback_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    media_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    player_type TEXT NOT NULL DEFAULT 'internal',
    quality TEXT NOT NULL DEFAULT 'auto',
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ
  );`,

  `CREATE TABLE IF NOT EXISTS iptv_playlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'url',
    source_value TEXT NOT NULL,
    auth_headers_json JSONB,
    epg_url TEXT,
    trusted_local BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    channel_count INTEGER NOT NULL DEFAULT 0,
    last_refreshed_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS iptv_channels (
    id TEXT PRIMARY KEY,
    playlist_id TEXT NOT NULL REFERENCES iptv_playlists(id) ON DELETE CASCADE,
    tvg_id TEXT,
    tvg_name TEXT,
    name TEXT NOT NULL,
    logo_url TEXT,
    group_title TEXT NOT NULL DEFAULT 'Uncategorized',
    language TEXT,
    country TEXT,
    stream_url TEXT NOT NULL,
    catchup_mode TEXT,
    catchup_source TEXT,
    catchup_days INTEGER,
    is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
    last_watched_at TIMESTAMPTZ,
    sort_order INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE INDEX IF NOT EXISTS iptv_channels_playlist_idx ON iptv_channels(playlist_id);`,
  `CREATE INDEX IF NOT EXISTS iptv_channels_group_idx ON iptv_channels(group_title);`,
  `CREATE INDEX IF NOT EXISTS iptv_channels_tvg_idx ON iptv_channels(tvg_id);`,
  `CREATE INDEX IF NOT EXISTS iptv_channels_name_idx ON iptv_channels(name);`,

  `CREATE TABLE IF NOT EXISTS epg_sources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'url',
    source_value TEXT NOT NULL,
    trusted_local BOOLEAN NOT NULL DEFAULT FALSE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    channel_count INTEGER NOT NULL DEFAULT 0,
    program_count INTEGER NOT NULL DEFAULT 0,
    last_refreshed_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS epg_programs (
    id TEXT PRIMARY KEY,
    epg_source_id TEXT NOT NULL REFERENCES epg_sources(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL,
    channel_name TEXT,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS epg_programs_source_idx ON epg_programs(epg_source_id);`,
  `CREATE INDEX IF NOT EXISTS epg_programs_channel_time_idx ON epg_programs(channel_id, start_time, end_time);`,
];

export async function runMigrations(executor: SqlExecutor): Promise<void> {
  for (const stmt of MIGRATION_STATEMENTS) {
    await executor.execute(stmt);
  }
}
