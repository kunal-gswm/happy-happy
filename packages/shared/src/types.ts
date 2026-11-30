export type ContentCategory =
  | 'movie'
  | 'series'
  | 'anime'
  | 'documentary'
  | 'short'
  | 'special'
  | 'miniseries'
  | 'regional'
  | 'international';

export type VideoResolution =
  | '480p'
  | '576p'
  | '720p'
  | '1080p'
  | '1440p'
  | '2160p'
  | 'original';

export type VideoFormat = 'mp4' | 'mkv' | 'webm' | 'mov' | 'hls' | 'dash' | 'other';
export type AudioCodec = 'aac' | 'ac3' | 'eac3' | 'dts' | 'flac' | 'opus' | 'mp3' | 'other';

export interface ExternalIds {
  tmdbId?: number;
  imdbId?: string;
  tvmazeId?: number;
  anilistId?: number;
  archiveId?: string;
}

export interface ArtworkSet {
  posterOriginal?: string;
  posterW500?: string;
  posterW342?: string;
  posterCached?: string;
  backdropOriginal?: string;
  backdropW1280?: string;
  logoUrl?: string;
}

export interface PersonSummary {
  id: string;
  name: string;
  role: 'actor' | 'director' | 'writer' | 'creator' | 'producer';
  character?: string;
  profileUrl?: string;
}

export type AvailabilityStatus =
  | 'playable'
  | 'local'
  | 'jellyfin'
  | 'public_domain'
  | 'unavailable';

export type RightsStatus = 'verified' | 'claimed' | 'unknown' | 'restricted';

export interface RightsMetadata {
  metadataSource: string;
  originalLicenseUrl?: string;
  licenseIdentifier?: string;
  rightsStatus: RightsStatus;
  verificationMethod: string;
  verifiedAt: string;
}

export interface MediaSummary {
  id: string;
  canonicalId?: string;
  title: string;
  originalTitle?: string;
  category: ContentCategory;
  releaseYear?: number;
  rating?: number;
  runtimeMinutes?: number;
  overview?: string;
  genres: string[];
  originalLanguage?: string;
  languages?: string[];
  country?: string;
  certification?: string;
  externalIds: ExternalIds;
  artwork: ArtworkSet;
  providerOrigin: 'tmdb' | 'imdb' | 'tvmaze' | 'anilist' | 'archive' | 'local';
  sourceProviders?: string[];
  hasPlayableSource?: boolean;
  availabilityStatus?: AvailabilityStatus;
  rights?: RightsMetadata;
  maxResolution?: VideoResolution;
  inWatchlist?: boolean;
}

export interface EpisodeDetail {
  id: string;
  seriesId: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  overview?: string;
  airDate?: string;
  runtimeMinutes?: number;
  stillUrl?: string;
  rating?: number;
  externalIds?: ExternalIds;
}

export interface SeasonDetail {
  id: string;
  seasonNumber: number;
  title: string;
  overview?: string;
  posterUrl?: string;
  airDate?: string;
  episodeCount: number;
  episodes: EpisodeDetail[];
}

export interface MediaDetail extends MediaSummary {
  releaseDate?: string;
  productionCompanies: string[];
  cast: PersonSummary[];
  crew: PersonSummary[];
  directors: PersonSummary[];
  trailerUrl?: string;
  seasons?: SeasonDetail[];
  similar: MediaSummary[];
}

export interface QualityVariant {
  id: string;
  label: string;
  resolution: VideoResolution;
  width?: number;
  height?: number;
  bitrateKbps?: number;
  format: VideoFormat;
  videoCodec?: string;
  audioCodec?: AudioCodec;
  hdrFormat?: 'HDR10' | 'HLG' | 'DolbyVision' | 'SDR';
  fileSizeBytes?: number;
  streamUrl: string;
  downloadUrl?: string;
  isDownloadable: boolean;
  supportsRange: boolean;
  requiresTranscode?: boolean;
}

export interface SubtitleTrack {
  id: string;
  language: string;
  label: string;
  format: 'vtt' | 'srt' | 'ass' | 'ssa' | 'embedded';
  url: string;
  isDefault?: boolean;
}

export interface AudioTrackInfo {
  index: number;
  language?: string;
  title?: string;
  codec: AudioCodec | string;
  channels?: number;
}

export type IdentityValidationStatus = 'VERIFIED_MATCH' | 'POSSIBLE_MATCH' | 'REJECTED';

export interface PlayableSource {
  id: string;
  providerId: string;
  providerName: string;
  providerType: 'local' | 'jellyfin' | 'plex' | 'archive' | 'custom' | 'official';
  title: string;
  matchedTitle: string;
  matchedYear?: number;
  matchConfidence: number;
  identityStatus?: IdentityValidationStatus;
  identityReason?: string;
  sourceDiscovered?: boolean;
  mediaIdentityVerified?: boolean;
  playbackFormatSupported?: boolean;
  licenseType: 'public_domain' | 'creative_commons' | 'user_owned' | 'authorized';
  variants: QualityVariant[];
  subtitles: SubtitleTrack[];
  audioTracks: AudioTrackInfo[];
  lastValidatedAt: string;
  available: boolean;
  isVlcCompatible: boolean;
  localFilePath?: string;
  isLive?: boolean;
}

export interface ProviderDiagnostic {
  providerId: string;
  providerName: string;
  enabled?: boolean;
  status?: 'available' | 'no_match' | 'rejected' | 'error' | 'disabled' | 'not_configured';
  identityStatus?: IdentityValidationStatus;
  matchedTitle?: string;
  matchedYear?: number;
  sourceDiscovered?: boolean;
  mediaIdentityVerified?: boolean;
  playbackFormatSupported?: boolean;
  resourceFormat?: string;
  resolution?: string;
  bitrateKbps?: number;
  codec?: string;
  available: boolean;
  lastValidation: string;
  failureReason?: string;
  latencyMs?: number;
}

export interface SourceResolutionResult {
  mediaId: string;
  canonicalTitle: string;
  sources: PlayableSource[];
  diagnostics: ProviderDiagnostic[];
  fallbackRecommendation?: string;
  resolvedAt: string;
}

export type DownloadStatus =
  | 'queued'
  | 'connecting'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadJob {
  id: string;
  mediaId: string;
  title: string;
  posterUrl?: string;
  quality: VideoResolution;
  format: VideoFormat;
  sourceUrl: string;
  destinationPath: string;
  totalBytes: number;
  downloadedBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  progressPercent: number;
  status: DownloadStatus;
  supportsResume: boolean;
  errorMessage?: string;
  importedToLibrary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SearchFilters {
  query?: string;
  category?: ContentCategory | 'all';
  genre?: string;
  yearFrom?: number;
  yearTo?: number;
  language?: string;
  resolution?: VideoResolution;
  format?: VideoFormat;
  audioCodec?: AudioCodec;
  sortBy?: 'popularity' | 'rating' | 'releaseDate' | 'title';
  page?: number;
  limit?: number;
}

export interface WatchProgressItem {
  mediaId: string;
  episodeId?: string;
  title: string;
  posterUrl?: string;
  backdropUrl?: string;
  positionSeconds: number;
  durationSeconds: number;
  progressPercent: number;
  completed: boolean;
  updatedAt: string;
}

export interface LocalLibraryFolder {
  id: string;
  path: string;
  label: string;
  category: ContentCategory;
  lastScannedAt?: string;
  itemCount: number;
}

export interface LocalMediaFile {
  id: string;
  folderId: string;
  filePath: string;
  fileName: string;
  parsedTitle: string;
  parsedYear?: number;
  seasonNumber?: number;
  episodeNumber?: number;
  category: ContentCategory;
  fileSizeBytes: number;
  durationSeconds?: number;
  resolution?: VideoResolution;
  videoCodec?: string;
  audioCodec?: string;
  bitrateKbps?: number;
  hdrFormat?: 'HDR10' | 'HLG' | 'DolbyVision' | 'SDR';
  format: VideoFormat;
  matchedMediaId?: string;
  posterUrl?: string;
  subtitleTracks: SubtitleTrack[];
  audioTracks: AudioTrackInfo[];
  chapters: Array<{ title: string; startSeconds: number; endSeconds: number }>;
  createdAt: string;
}

export interface VlcStatus {
  detected: boolean;
  executablePath?: string;
  version?: string;
  platform: string;
  detectionMethod?: string;
}

export interface UserPreferences {
  preferredPlayer: 'internal' | 'vlc';
  preferredQuality: VideoResolution | 'auto';
  preferredLanguage: string;
  subtitleFontSize: number;
  subtitleColor: string;
  subtitleBgOpacity: number;
  subtitleDelayMs: number;
  autoPlayNextEpisode: boolean;
  maxConcurrentDownloads: number;
  reducedMotion: boolean;
  vlcExecutablePath?: string;
}

// -------------------- IPTV & EPG Types --------------------

export interface IptvPlaylistDto {
  id: string;
  name: string;
  sourceType: 'url' | 'file';
  sourceValue: string;
  epgUrl?: string;
  trustedLocal: boolean;
  enabled: boolean;
  hasAuth: boolean;
  channelCount: number;
  lastRefreshedAt?: string;
  lastError?: string;
}

export interface EpgProgramDto {
  id: string;
  epgSourceId: string;
  channelId: string;
  channelName?: string;
  title: string;
  description?: string;
  category?: string;
  startTime: string;
  endTime: string;
}

export interface IptvChannelDto {
  id: string;
  playlistId: string;
  tvgId?: string;
  tvgName?: string;
  name: string;
  logoUrl?: string;
  groupTitle: string;
  language?: string;
  country?: string;
  streamUrl: string;
  catchupMode?: string;
  catchupSource?: string;
  catchupDays?: number;
  isFavorite: boolean;
  lastWatchedAt?: string;
  currentProgram?: EpgProgramDto | null;
  nextProgram?: EpgProgramDto | null;
}

export interface EpgSourceDto {
  id: string;
  name: string;
  sourceType: 'url' | 'file';
  sourceValue: string;
  trustedLocal: boolean;
  enabled: boolean;
  channelCount: number;
  programCount: number;
  lastRefreshedAt?: string;
  lastError?: string;
}
