import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  Captions,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PlayableSource, QualityVariant, SubtitleTrack } from '@happy-happy/shared';
import { BrandLogo } from './BrandLogo.js';

interface CustomPlayerProps {
  title: string;
  source: PlayableSource;
  initialVariant?: QualityVariant;
  initialPositionSeconds?: number;
  onProgress?: (positionSeconds: number, durationSeconds: number) => void;
  onClose?: () => void;
  onNextEpisode?: () => void;
  onPreviousEpisode?: () => void;
  onOpenVlc?: () => void;
  onFallbackSource?: () => void;
  fallbackSourceLabel?: string;
  channelLogoUrl?: string;
  subtitleText?: string;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function CustomPlayer({
  title,
  source,
  initialVariant,
  initialPositionSeconds = 0,
  onProgress,
  onClose,
  onNextEpisode,
  onPreviousEpisode,
  onOpenVlc,
  onFallbackSource,
  fallbackSourceLabel,
  channelLogoUrl,
  subtitleText,
}: CustomPlayerProps) {
  const isLive = Boolean(source.isLive);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [activeVariant, setActiveVariant] = useState<QualityVariant>(
    initialVariant || source.variants[0]
  );
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialPositionSeconds);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState<SubtitleTrack | null>(
    source.subtitles[0] ?? null
  );
  const [subtitleFontSize, setSubtitleFontSize] = useState(20);
  const [subtitleDelayMs, setSubtitleDelayMs] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [droppedFrames, setDroppedFrames] = useState(0);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [upNextDismissed, setUpNextDismissed] = useState(false);

  useEffect(() => {
    setActiveVariant(initialVariant || source.variants[0]);
    setActiveSubtitle(source.subtitles[0] ?? null);
    setPlaybackError(null);
    setUpNextDismissed(false);
  }, [source, initialVariant]);

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (playing && !showSettings) setShowControls(false);
    }, 3000);
  }, [playing, showSettings]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeVariant) return;

    setPlaybackError(null);
    setIsLoading(true);
    setPlaying(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const src = activeVariant.streamUrl;
    const isHls = activeVariant.format === 'hls' || src.includes('.m3u8');
    let onLoaded: (() => void) | null = null;
    let hlsRecoveries = 0;
    const MAX_HLS_RECOVERIES = 1;
    const attemptPlay = () => {
      void video.play().catch((err: unknown) => {
        if (err instanceof Error && err.name === 'NotAllowedError' && !video.muted) {
          video.muted = true;
          setMuted(true);
          void video.play().catch(() => {});
        }
      });
    };
    const loadTimeout = window.setTimeout(() => {
      setIsLoading(false);
    }, 15000);

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        abrEwmaDefaultEstimate: 5_000_000,
        startLevel: -1,
        ...(isLive
          ? {
              liveSyncDurationCount: 3,
              liveMaxLatencyDurationCount: 6,
              manifestLoadingMaxRetry: 3,
              fragLoadingMaxRetry: 3,
            }
          : {}),
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsLoading(false);
        if (hls.levels && hls.levels.length > 0) {
          setHlsLevels(
            hls.levels.map((lvl, index) => ({
              index,
              label: lvl.height
                ? `${lvl.height}p${lvl.bitrate ? ` (${Math.round(lvl.bitrate / 1000)} kbps)` : ''}`
                : `Stream ${index + 1}`,
            }))
          );
        }
        if (!isLive && initialPositionSeconds > 1) video.currentTime = initialPositionSeconds;
        attemptPlay();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          if (hlsRecoveries < MAX_HLS_RECOVERIES) {
            const status = (data.response as { code?: number } | undefined)?.code ?? 0;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && data.details !== 'manifestParsingError') {
              hlsRecoveries += 1;
              hls.recoverMediaError();
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && ![401, 403, 404].includes(status)) {
              hlsRecoveries += 1;
              hls.startLoad();
              return;
            }
          }
          setIsLoading(false);
          setPlaying(false);
          setPlaybackError(`Stream error: ${data.details}. Try retrying, switching quality, or opening in VLC.`);
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
        }
      });
      hlsRef.current = hls;
    } else {
      video.src = src;
      onLoaded = () => {
        setIsLoading(false);
        if (initialPositionSeconds > 1 && video.currentTime < 1) {
          video.currentTime = initialPositionSeconds;
        }
        attemptPlay();
      };
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
    }

    return () => {
      window.clearTimeout(loadTimeout);
      if (onLoaded) {
        video.removeEventListener('loadedmetadata', onLoaded);
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [activeVariant, initialPositionSeconds, reloadNonce]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const v = videoRef.current;
      if (!v) return;
      if (v.buffered.length > 0) {
        setBufferedSec(Math.max(0, v.buffered.end(v.buffered.length - 1) - v.currentTime));
      }
      const quality = v.getVideoPlaybackQuality?.();
      if (quality) setDroppedFrames(quality.droppedVideoFrames);

      if (onProgress && v.duration > 0 && !v.paused) {
        onProgress(v.currentTime, v.duration);
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [onProgress]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen();
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen();
      setIsFullscreen(false);
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await v.requestPictureInPicture();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const v = videoRef.current;
      if (!v) return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'f':
          e.preventDefault();
          void toggleFullscreen();
          break;
        case 'm':
          e.preventDefault();
          v.muted = !v.muted;
          setMuted(v.muted);
          break;
        case 'arrowleft':
          e.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - 10);
          break;
        case 'arrowright':
          e.preventDefault();
          v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
          break;
        case 'arrowup':
          e.preventDefault();
          v.volume = Math.min(1, v.volume + 0.1);
          setVolume(v.volume);
          break;
        case 'arrowdown':
          e.preventDefault();
          v.volume = Math.max(0, v.volume - 0.1);
          setVolume(v.volume);
          break;
      }
      resetHideTimer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, toggleFullscreen, resetHideTimer]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      className="neu-raised relative flex aspect-video w-full flex-col justify-between overflow-hidden rounded-[20px] bg-[#0B0C0E] select-none"
    >
      <video
        ref={videoRef}
        className="h-full w-full object-contain"
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false);
          if (onProgress && videoRef.current && videoRef.current.duration > 0) {
            onProgress(videoRef.current.currentTime, videoRef.current.duration);
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration);
          setIsLoading(false);
        }}
        onCanPlay={() => setIsLoading(false)}
        onError={() => {
          setIsLoading(false);
          setPlaying(false);
          setPlaybackError(
            'Browser could not decode this media format or stream. Try retrying, switching quality, or opening in VLC.'
          );
        }}
      >
        {activeSubtitle && (
          <track
            key={activeSubtitle.id || activeSubtitle.url}
            kind="subtitles"
            src={activeSubtitle.url}
            srcLang={activeSubtitle.language}
            label={activeSubtitle.label}
            default
          />
        )}
      </video>

      {/* Loading Indicator */}
      {isLoading && !playbackError && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0E1013]/40">
          <div className="rounded-full border-2 border-[#C8B99B] border-t-transparent h-8 w-8 animate-spin" />
        </div>
      )}

      {/* Top Bar */}
      <div
        className={`absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-[#0E1013]/90 to-transparent px-5 py-4 transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex items-center gap-3">
          {channelLogoUrl ? (
            <img
              src={channelLogoUrl}
              alt={title}
              className="h-8 w-8 rounded-[6px] bg-[#14161A] object-contain p-0.5"
            />
          ) : (
            <BrandLogo variant="monochrome" size="xs" showWordmark={false} className="opacity-70" />
          )}
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold text-[#F0F1F3]">{title}</h3>
              {isLive && (
                <span className="rounded-[6px] bg-[#CE8585]/20 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#CE8585] uppercase">
                  LIVE
                </span>
              )}
            </div>
            <p className="text-[12px] text-[#A0A5AD]">
              {subtitleText || `${source.providerName} • ${activeVariant.label}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowStats((s) => !s)}
            className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
            title="Playback Statistics"
          >
            <Activity className="h-4 w-4" />
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
              title="Close Player"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Stats Overlay */}
      {showStats && (
        <div className="neu-raised absolute left-5 top-16 rounded-[12px] p-3.5 text-[12px] text-[#A0A5AD]">
          <div>
            Resolution:{' '}
            {videoRef.current?.videoWidth
              ? `${videoRef.current.videoWidth}x${videoRef.current.videoHeight}`
              : activeVariant.resolution}
          </div>
          <div>Format: {activeVariant.format.toUpperCase()}</div>
          <div>Codec: {activeVariant.videoCodec || 'auto'}</div>
          <div>Bitrate: {activeVariant.bitrateKbps ? `${activeVariant.bitrateKbps} kbps` : 'N/A'}</div>
          <div>Buffer ahead: {bufferedSec.toFixed(1)}s</div>
          <div>Dropped frames: {droppedFrames}</div>
        </div>
      )}

      {/* Playback Error */}
      {playbackError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0E1013]/90 p-6 text-center">
          <p className="max-w-md text-[14px] text-[#CE8585]">{playbackError}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <button
              onClick={() => setReloadNonce((n) => n + 1)}
              className="neu-btn rounded-[10px] px-4 py-2 text-[13px] font-semibold text-[#F0F1F3]"
            >
              Retry
            </button>
            {onFallbackSource && (
              <button
                onClick={onFallbackSource}
                className="neu-btn rounded-[10px] px-4 py-2 text-[13px] font-semibold text-[#A8B9D1]"
              >
                {fallbackSourceLabel || 'Switch Source'}
              </button>
            )}
            {onOpenVlc && (
              <button
                onClick={onOpenVlc}
                className="neu-btn-accent rounded-[10px] px-4 py-2 text-[13px] font-semibold"
              >
                Open in VLC
              </button>
            )}
          </div>
        </div>
      )}

      {/* Up Next Episode Countdown (adapted from muffin-monorepo MinimalPlayer) */}
      {onNextEpisode &&
        !isLive &&
        !playbackError &&
        !upNextDismissed &&
        duration > 30 &&
        duration - currentTime > 0 &&
        duration - currentTime <= 15 && (
          <div className="neu-elevated absolute bottom-20 left-5 z-20 flex items-center gap-4 rounded-[14px] px-4 py-3 text-[13px] text-[#F0F1F3]">
            <span>Up Next in {Math.max(1, Math.ceil(duration - currentTime))}s</span>
            <button
              onClick={onNextEpisode}
              className="neu-btn-accent rounded-[8px] px-3 py-1.5 text-[12px] font-semibold"
            >
              Play Next
            </button>
            <button
              onClick={() => setUpNextDismissed(true)}
              className="text-[12px] text-[#A0A5AD] hover:text-[#F0F1F3]"
            >
              Cancel
            </button>
          </div>
        )}

      {/* Floating Settings Panel */}
      {showSettings && (
        <div className="neu-elevated absolute bottom-20 right-5 z-20 w-72 rounded-[16px] p-4 text-[12px] text-[#F0F1F3]">
          <div className="mb-3 font-semibold text-[#F0F1F3]">Playback & Subtitles</div>
          <label className="block text-[#A0A5AD]">Quality</label>
          <select
            value={activeVariant.id}
            onChange={(e) => {
              const found = source.variants.find((v) => v.id === e.target.value);
              if (found) setActiveVariant(found);
            }}
            className="neu-recessed mt-1 w-full rounded-[8px] px-2.5 py-1.5 text-[#F0F1F3]"
          >
            {source.variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>

          {hlsLevels.length > 1 && (
            <>
              <label className="mt-3 block text-[#A0A5AD]">Stream Resolution (HLS)</label>
              <select
                value={selectedHlsLevel}
                onChange={(e) => {
                  const lvl = Number(e.target.value);
                  setSelectedHlsLevel(lvl);
                  if (hlsRef.current) {
                    hlsRef.current.currentLevel = lvl;
                  }
                }}
                className="neu-recessed mt-1 w-full rounded-[8px] px-2.5 py-1.5 text-[#F0F1F3]"
              >
                <option value={-1}>Auto (Adaptive)</option>
                {hlsLevels.map((l) => (
                  <option key={l.index} value={l.index}>
                    {l.label}
                  </option>
                ))}
              </select>
            </>
          )}

          <label className="mt-3 block text-[#A0A5AD]">Playback Speed</label>
          <select
            value={playbackRate}
            onChange={(e) => {
              const rate = Number(e.target.value);
              setPlaybackRate(rate);
              if (videoRef.current) videoRef.current.playbackRate = rate;
            }}
            className="neu-recessed mt-1 w-full rounded-[8px] px-2.5 py-1.5 text-[#F0F1F3]"
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>

          {source.subtitles.length > 0 && (
            <>
              <label className="mt-3 block text-[#A0A5AD]">Subtitles</label>
              <select
                value={activeSubtitle?.id || ''}
                onChange={(e) => {
                  const found = source.subtitles.find((s) => s.id === e.target.value) || null;
                  setActiveSubtitle(found);
                }}
                className="neu-recessed mt-1 w-full rounded-[8px] px-2.5 py-1.5 text-[#F0F1F3]"
              >
                <option value="">Off</option>
                {source.subtitles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.language})
                  </option>
                ))}
              </select>
            </>
          )}

          <div className="mt-3 flex items-center justify-between text-[#A0A5AD]">
            <span>Size: {subtitleFontSize}px</span>
            <input
              type="range"
              min={14}
              max={32}
              value={subtitleFontSize}
              onChange={(e) => setSubtitleFontSize(Number(e.target.value))}
              className="accent-[#A8B9D1]"
            />
          </div>

          <div className="mt-2 flex items-center justify-between text-[#A0A5AD]">
            <span>Delay: {subtitleDelayMs}ms</span>
            <input
              type="range"
              min={-2000}
              max={2000}
              step={100}
              value={subtitleDelayMs}
              onChange={(e) => setSubtitleDelayMs(Number(e.target.value))}
              className="accent-[#A8B9D1]"
            />
          </div>
        </div>
      )}

      {/* Bottom Controls */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0E1013]/95 via-[#0E1013]/70 to-transparent px-5 pb-4 pt-10 transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {/* Recessed Seek Bar (VOD only; hidden for live non-seekable streams) */}
        {!isLive && (
          <div className="neu-recessed relative mb-3 h-2 w-full overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-[#A8B9D1]"
              style={{ width: `${progressPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 100}
              value={currentTime}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (videoRef.current) videoRef.current.currentTime = val;
                setCurrentTime(val);
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {onPreviousEpisode && (
              <button
                onClick={onPreviousEpisode}
                className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
                title="Previous Episode"
              >
                <SkipBack className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={togglePlay}
              className="neu-btn-accent rounded-[10px] p-2.5"
              title="Play / Pause (Space)"
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
            </button>
            {onNextEpisode && (
              <button
                onClick={onNextEpisode}
                className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
                title="Next Episode"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            )}

            <button
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.muted = !videoRef.current.muted;
                  setMuted(videoRef.current.muted);
                }
              }}
              className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                if (videoRef.current) {
                  videoRef.current.volume = v;
                  videoRef.current.muted = v === 0;
                  setMuted(v === 0);
                }
              }}
              className="hidden w-20 accent-[#A8B9D1] sm:block"
            />
            <span className="ml-2 text-[12px] tabular-nums text-[#A0A5AD]">
              {isLive ? 'LIVE STREAM' : `${formatTime(currentTime)} / ${formatTime(duration)}`}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {source.subtitles.length > 0 && (
              <button
                onClick={() =>
                  setActiveSubtitle((prev) => (prev ? null : source.subtitles[0] || null))
                }
                className={`neu-btn rounded-[8px] p-2 ${
                  activeSubtitle ? 'text-[#A8B9D1]' : 'text-[#A0A5AD]'
                }`}
                title="Toggle Subtitles"
              >
                <Captions className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => setShowSettings((s) => !s)}
              className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
              title="Quality & Settings"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            <button
              onClick={() => void togglePiP()}
              className="neu-btn hidden rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3] sm:block"
              title="Picture in Picture"
            >
              <PictureInPicture2 className="h-4 w-4" />
            </button>
            <button
              onClick={() => void toggleFullscreen()}
              className="neu-btn rounded-[8px] p-2 text-[#A0A5AD] hover:text-[#F0F1F3]"
              title="Fullscreen (F)"
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
