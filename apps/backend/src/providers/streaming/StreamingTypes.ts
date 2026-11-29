import type {
  PlayableSource,
  ProviderDiagnostic,
  SubtitleTrack,
  VideoFormat,
  VideoResolution,
} from '@happy-happy/shared';

export type StreamingPlaybackMode = 'native' | 'embed';

export interface StreamingProviderSettings {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  maxRetries: number;
  trustedLocal: boolean;
}

export interface StreamingProviderHealth {
  providerId: string;
  providerName: string;
  enabled: boolean;
  healthy: boolean;
  lastCheckedAt: string;
  lastLatencyMs?: number;
  consecutiveFailures: number;
  lastError?: string;
}

export interface StreamingPlaybackSession {
  id: string;
  mediaId: string;
  episodeId?: string;
  title: string;
  providerId: string;
  providerName: string;
  variantId: string;
  format: VideoFormat;
  resolution: VideoResolution;
  mode: StreamingPlaybackMode;
  /** Stored server-side only; never returned to renderer */
  upstreamUrl: string;
  /** Stored server-side only; never returned or logged to renderer */
  playbackHeaders?: Record<string, string>;
  trustedLocal: boolean;
  subtitles: SubtitleTrack[];
  createdAt: string;
  expiresAt: string;
  endedAt?: string;
}

export interface PublicStreamingSession {
  id: string;
  mediaId: string;
  episodeId?: string;
  title: string;
  providerId: string;
  providerName: string;
  mode: StreamingPlaybackMode;
  playbackUrl: string;
  format: VideoFormat;
  resolution: VideoResolution;
  subtitles: SubtitleTrack[];
  createdAt: string;
  expiresAt: string;
}

export interface StreamingResolutionResult {
  sources: PlayableSource[];
  diagnostics: ProviderDiagnostic[];
  resolvedAt: string;
}
