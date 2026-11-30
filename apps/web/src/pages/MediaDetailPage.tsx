import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Download,
  ExternalLink,
  Play,
  Server,
  Star,
  XCircle,
} from 'lucide-react';
import {
  resolveBackdropUrl,
  resolvePosterUrl,
  type MediaDetail,
  type PlayableSource,
  type QualityVariant,
  type SourceResolutionResult,
} from '@happy-happy/shared';
import { api } from '../api/client.js';
import { CustomPlayer } from '../components/CustomPlayer.js';
import { MediaRow } from '../components/MediaRow.js';
import { pageVariants } from '../design/motion.js';

function CastAvatar({ name, profileUrl }: { name: string; profileUrl?: string }) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

  return (
    <div className="neu-recessed mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-[12px] bg-[#1B1E23]">
      {profileUrl && !failed ? (
        <img
          src={profileUrl}
          alt={name}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="text-[20px] font-semibold tracking-wider text-[#A8B9D1]">
          {initials || '?'}
        </span>
      )}
    </div>
  );
}

export function MediaDetailPage() {
  const { id } = useParams<{ id: string }>();
  const mediaId = id ? decodeURIComponent(id) : '';

  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [resolution, setResolution] = useState<SourceResolutionResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [resolvingSources, setResolvingSources] = useState(true);
  const [inWatchlist, setInWatchlist] = useState(false);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<{
    season: number;
    episode: number;
    id: string;
    title: string;
  } | null>(null);

  const [activePlayer, setActivePlayer] = useState<{
    source: PlayableSource;
    variant: QualityVariant;
    resumeSeconds: number;
    sessionId?: string;
    mode?: 'native' | 'embed';
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!mediaId) return;
    let active = true;
    setLoading(true);
    setResolvingSources(true);
    setDetail(null);
    setResolution(null);
    setActivePlayer(null);
    setSelectedEpisode(null);

    api
      .getMediaDetail(mediaId)
      .then((d) => {
        if (!active) return;
        setDetail(d);
        setInWatchlist(Boolean(d.inWatchlist));
        if (d.seasons?.length) {
          setSelectedSeason(d.seasons[0].seasonNumber);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    api
      .resolveSources(mediaId)
      .then((res) => {
        if (active) setResolution(res);
      })
      .finally(() => {
        if (active) setResolvingSources(false);
      });

    return () => {
      active = false;
    };
  }, [mediaId]);

  const sourcesSectionRef = useRef<HTMLElement | null>(null);

  const handleEpisodeSelect = async (
    seasonNum: number,
    epNum: number,
    epId: string,
    epTitle: string
  ) => {
    setSelectedEpisode({ season: seasonNum, episode: epNum, id: epId, title: epTitle });
    setResolvingSources(true);
    sourcesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const res = await api.resolveSources(mediaId, seasonNum, epNum);
      setResolution(res);
    } finally {
      setResolvingSources(false);
    }
  };

  const handleToggleWatchlist = async () => {
    if (!detail) return;
    if (inWatchlist) {
      await api.removeFromWatchlist(detail.id);
      setInWatchlist(false);
    } else {
      await api.addToWatchlist(detail);
      setInWatchlist(true);
    }
  };

  const handlePlayInternal = async (source: PlayableSource, variant: QualityVariant) => {
    if (activePlayer?.sessionId) {
      void api.endStreamingSession(activePlayer.sessionId).catch(() => {});
    }
    const prog = await api.getMediaProgress(mediaId, selectedEpisode?.id);
    let sessionId: string | undefined;
    let mode: 'native' | 'embed' = 'native';
    let effectiveVariant = variant;
    let effectiveSource = source;

    let mergedSubtitles = [...source.subtitles];
    if (detail && mergedSubtitles.length === 0) {
      try {
        const tmdbId = mediaId.startsWith('tmdb:') ? mediaId.split(':').pop() : undefined;
        const imdbId =
          detail.externalIds?.imdbId ||
          (mediaId.startsWith('imdb:') ? mediaId.slice('imdb:'.length) : undefined);
        if (tmdbId || imdbId) {
          const subRes = await Promise.race([
            api.getStreambertSubtitles({
              tmdbId,
              imdbId,
              mediaType: detail.category === 'series' ? 'tv' : 'movie',
              season: selectedEpisode?.season,
              episode: selectedEpisode?.episode,
            }),
            new Promise<{ tracks: typeof mergedSubtitles }>((resolve) =>
              setTimeout(() => resolve({ tracks: [] }), 2500)
            ),
          ]);
          if (subRes.tracks.length > 0) {
            mergedSubtitles = subRes.tracks.slice(0, 8);
          }
        }
      } catch {
        // Subtitle lookup is best-effort
      }
    }

    try {
      const { session } = await api.createStreamingSession({
        mediaId,
        episodeId: selectedEpisode?.id,
        title: detail?.title || source.title,
        providerId: source.providerId,
        providerName: source.providerName,
        variantId: variant.id,
        format: variant.format,
        resolution: variant.resolution,
        streamUrl: variant.streamUrl,
        subtitles: mergedSubtitles,
      });
      sessionId = session.id;
      mode = session.mode;
      effectiveVariant = { ...variant, streamUrl: session.playbackUrl };
      effectiveSource = {
        ...source,
        subtitles: session.subtitles,
        variants: source.variants.map((v) =>
          v.id === variant.id ? { ...v, streamUrl: session.playbackUrl } : v
        ),
      };
    } catch {
      // Fallback to direct source when session proxy is not needed
    }

    setActivePlayer({
      source: effectiveSource,
      variant: effectiveVariant,
      resumeSeconds: prog.progress?.positionSeconds ?? 0,
      sessionId,
      mode,
    });
  };

  const closeActivePlayer = () => {
    if (activePlayer?.sessionId) {
      void api.endStreamingSession(activePlayer.sessionId).catch(() => {});
    }
    setActivePlayer(null);
  };

  const handleStepEpisode = async (offset: number) => {
    if (!selectedEpisode || !detail?.seasons) return;
    const seasonObj = detail.seasons.find((s) => s.seasonNumber === selectedEpisode.season);
    if (!seasonObj) return;
    const idx = seasonObj.episodes.findIndex((e) => e.id === selectedEpisode.id);
    if (idx < 0) return;
    const target = seasonObj.episodes[idx + offset];
    if (!target) return;
    setSelectedEpisode({
      season: target.seasonNumber,
      episode: target.episodeNumber,
      id: target.id,
      title: target.title,
    });
    setResolvingSources(true);
    try {
      const res = await api.resolveSources(mediaId, target.seasonNumber, target.episodeNumber);
      setResolution(res);
      if (res.sources[0]?.variants[0]) {
        await handlePlayInternal(res.sources[0], res.sources[0].variants[0]);
      }
    } finally {
      setResolvingSources(false);
    }
  };

  const handleOpenVlc = async (source: PlayableSource, variant: QualityVariant) => {
    try {
      const prog = await api.getMediaProgress(mediaId, selectedEpisode?.id);
      const target = source.localFilePath || variant.streamUrl;
      await api.launchVlc(target, prog.progress?.positionSeconds, detail?.title);
      setStatusMessage('Launched in VLC Media Player.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Could not launch VLC');
    }
  };

  const handleDownload = async (variant: QualityVariant) => {
    if (!detail || !variant.downloadUrl) return;
    try {
      await api.enqueueDownload({
        mediaId: detail.id,
        title: selectedEpisode
          ? `${detail.title} S${String(selectedEpisode.season).padStart(2, '0')}E${String(selectedEpisode.episode).padStart(2, '0')}`
          : detail.title,
        posterUrl: resolvePosterUrl(detail.artwork, detail.title, 'w500'),
        quality: variant.resolution,
        format: variant.format,
        sourceUrl: variant.downloadUrl,
      });
      setStatusMessage('Added to Download Manager.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Download failed');
    }
  };

  if (loading) {
    return <div className="neu-raised h-[420px] animate-pulse rounded-[24px]" />;
  }

  if (!detail) {
    return (
      <div className="neu-raised rounded-[20px] p-10 text-center text-[14px] text-[#A0A5AD]">
        Media item not found.
      </div>
    );
  }

  const poster = resolvePosterUrl(detail.artwork, detail.title, 'original');
  const backdrop = resolveBackdropUrl(detail.artwork) || poster;
  const activeSeasonObj = detail.seasons?.find((s) => s.seasonNumber === selectedSeason);
  const verifiedSources = (resolution?.sources || []).filter(
    (s) =>
      (!s.identityStatus || s.identityStatus === 'VERIFIED_MATCH') &&
      s.mediaIdentityVerified !== false &&
      s.available
  );
  const primarySource = verifiedSources[0];
  const primaryVariant = primarySource?.variants[0];

  return (
    <motion.div
      variants={pageVariants}
      initial="initial"
      animate="animate"
      className="space-y-10 pb-16"
    >
      {statusMessage && (
        <div className="neu-raised flex items-center justify-between rounded-[12px] px-4 py-3 text-[13px] text-[#F0F1F3]">
          <span>{statusMessage}</span>
          <button
            onClick={() => setStatusMessage(null)}
            className="text-[#A8B9D1] hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {activePlayer && activePlayer.mode === 'embed' ? (
        <div className="neu-raised overflow-hidden rounded-[20px] bg-[#0B0C0E]">
          <div className="flex items-center justify-between px-5 py-3">
            <div className="text-[14px] font-semibold text-[#F0F1F3]">
              {detail.title} • {activePlayer.source.providerName} (Isolated Embed)
            </div>
            <button
              onClick={closeActivePlayer}
              className="neu-btn rounded-[8px] px-3 py-1.5 text-[12px] text-[#A0A5AD] hover:text-[#F0F1F3]"
            >
              Close
            </button>
          </div>
          <iframe
            src={activePlayer.variant.streamUrl}
            title={detail.title}
            sandbox="allow-scripts allow-same-origin"
            className="aspect-video w-full border-0"
            allowFullScreen
          />
        </div>
      ) : activePlayer ? (
        <CustomPlayer
          title={
            selectedEpisode
              ? `${detail.title} — S${selectedEpisode.season}E${selectedEpisode.episode}: ${selectedEpisode.title}`
              : detail.title
          }
          source={activePlayer.source}
          initialVariant={activePlayer.variant}
          initialPositionSeconds={activePlayer.resumeSeconds}
          onClose={closeActivePlayer}
          onPreviousEpisode={selectedEpisode ? () => void handleStepEpisode(-1) : undefined}
          onNextEpisode={selectedEpisode ? () => void handleStepEpisode(1) : undefined}
          onOpenVlc={() => handleOpenVlc(activePlayer.source, activePlayer.variant)}
          onFallbackSource={(() => {
            const allTargets = (resolution?.sources || []).flatMap((s) =>
              s.variants.map((v) => ({ source: s, variant: v }))
            );
            const idx = allTargets.findIndex(
              (t) =>
                t.source.providerId === activePlayer.source.providerId &&
                t.variant.id === activePlayer.variant.id
            );
            if (allTargets.length > 1) {
              const next = allTargets[(idx + 1) % allTargets.length]!;
              return () => void handlePlayInternal(next.source, next.variant);
            }
            return undefined;
          })()}
          fallbackSourceLabel="Switch Source"
          onProgress={(pos, dur) => {
            void api.saveProgress({
              mediaId: detail.id,
              episodeId: selectedEpisode?.id,
              title: detail.title,
              posterUrl: poster,
              backdropUrl: backdrop,
              positionSeconds: pos,
              durationSeconds: dur,
            });
          }}
        />
      ) : null}

      {/* Cinematic Hero */}
      <div className="neu-raised relative overflow-hidden rounded-[24px] bg-[#1C1F24]">
        <div className="absolute inset-0 h-96 overflow-hidden opacity-30">
          <img src={backdrop} alt="" className="h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1C1F24] via-[#1C1F24]/75 to-transparent" />
        </div>

        <div className="relative flex flex-col gap-8 p-6 sm:flex-row sm:p-10">
          <div className="neu-raised shrink-0 self-center rounded-[16px] p-1.5 sm:self-start">
            <img
              src={poster}
              alt={detail.title}
              className="w-44 rounded-[12px] object-cover md:w-56"
            />
          </div>

          <div className="flex-1 space-y-5">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-[#A0A5AD]">
                <span className="neu-recessed rounded-[8px] px-2.5 py-1 uppercase tracking-wider text-[#A8B9D1]">
                  {detail.category}
                </span>
                {detail.releaseYear && (
                  <span className="neu-recessed rounded-[8px] px-2.5 py-1">
                    {detail.releaseYear}
                  </span>
                )}
                {detail.runtimeMinutes && (
                  <span className="neu-recessed rounded-[8px] px-2.5 py-1">
                    {detail.runtimeMinutes} min
                  </span>
                )}
                {detail.originalLanguage && (
                  <span className="neu-recessed rounded-[8px] px-2.5 py-1 uppercase">
                    {detail.originalLanguage}
                  </span>
                )}
                {detail.rating && (
                  <span className="neu-recessed inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-[#D4AD76]">
                    <Star className="h-3.5 w-3.5 fill-current" />
                    {detail.rating.toFixed(1)}
                  </span>
                )}
              </div>

              <h1 className="mt-3 text-3xl font-bold tracking-tight text-[#F0F1F3] sm:text-5xl">
                {detail.title}
              </h1>
            </div>

            {detail.genres.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {detail.genres.map((g) => (
                  <span
                    key={g}
                    className="neu-recessed rounded-[8px] px-3 py-1 text-[12px] text-[#A0A5AD]"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}

            {detail.overview && (
              <p className="max-w-3xl text-[15px] leading-relaxed text-[#A0A5AD]">
                {detail.overview}
              </p>
            )}

            {detail.directors.length > 0 && (
              <div className="text-[13px] text-[#707782]">
                Directed by{' '}
                <span className="font-medium text-[#F0F1F3]">
                  {detail.directors.map((d) => d.name).join(', ')}
                </span>
              </div>
            )}

            {/* Raised Neumorphic Action Panel */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {primarySource && primaryVariant && (
                <button
                  onClick={() => void handlePlayInternal(primarySource, primaryVariant)}
                  className="neu-btn-accent inline-flex items-center gap-2 rounded-[12px] px-5 py-3 text-[14px] font-semibold"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Play
                </button>
              )}

              {primarySource && primaryVariant?.isDownloadable && primaryVariant.downloadUrl && (
                <button
                  onClick={() => void handleDownload(primaryVariant)}
                  className="neu-btn inline-flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-medium"
                >
                  <Download className="h-4 w-4 text-[#A8B9D1]" />
                  Download
                </button>
              )}

              {primarySource?.isVlcCompatible && primaryVariant && (
                <button
                  onClick={() => void handleOpenVlc(primarySource, primaryVariant)}
                  className="neu-btn inline-flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-medium"
                >
                  <ExternalLink className="h-4 w-4 text-[#A8B9D1]" />
                  Open with VLC
                </button>
              )}

              <button
                onClick={() => void handleToggleWatchlist()}
                className={`neu-btn inline-flex items-center gap-2 rounded-[12px] px-4 py-3 text-[14px] font-medium ${
                  inWatchlist ? 'text-[#A8B9D1]' : 'text-[#A0A5AD]'
                }`}
              >
                <Bookmark className={`h-4 w-4 ${inWatchlist ? 'fill-current text-[#A8B9D1]' : ''}`} />
                {inWatchlist ? 'In Watchlist' : 'Add to Watchlist'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Authorized Source Availability Panel */}
      <section ref={sourcesSectionRef} className="space-y-4 scroll-mt-24">
        <h2 className="text-[22px] font-semibold tracking-tight text-[#F0F1F3]">
          Authorized Sources{' '}
          {selectedEpisode ? `• S${selectedEpisode.season}E${selectedEpisode.episode}` : ''}
        </h2>

        {resolvingSources ? (
          <div className="neu-raised h-28 animate-pulse rounded-[20px]" />
        ) : verifiedSources.length > 0 ? (
          <div className="space-y-4">
            {verifiedSources.map((src) => (
              <div key={src.id} className="neu-raised rounded-[20px] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[15px] font-semibold text-[#F0F1F3]">
                      {src.providerName}
                    </div>
                    <div className="text-[12px] text-[#707782]">
                      Matched: {src.matchedTitle}
                      {src.matchedYear && !src.matchedTitle.includes(String(src.matchedYear))
                        ? ` (${src.matchedYear})`
                        : ''}{' '}
                      • License: {src.licenseType.replace('_', ' ')}
                    </div>
                  </div>
                  <span className="neu-recessed rounded-[8px] px-3 py-1 text-[12px] font-medium text-[#80B89B]">
                    Verified Available
                  </span>
                </div>

                <div className="divide-y divide-white/[0.04]">
                  {src.variants.map((variant) => (
                    <div
                      key={variant.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center gap-3 text-[13px]">
                        <span className="font-semibold text-[#F0F1F3]">{variant.label}</span>
                        <span className="neu-recessed rounded-[6px] px-2 py-0.5 text-[11px] uppercase text-[#A8B9D1]">
                          {variant.format}
                        </span>
                        <span className="text-[#A0A5AD]">{variant.videoCodec || 'auto'}</span>
                        <span className="text-[#707782]">{variant.audioCodec || 'auto'}</span>
                        {variant.fileSizeBytes && (
                          <span className="text-[#707782]">
                            {(variant.fileSizeBytes / (1024 * 1024)).toFixed(0)} MB
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => void handlePlayInternal(src, variant)}
                          className="neu-btn-accent inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] font-semibold"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Play
                        </button>
                        {src.isVlcCompatible && (
                          <button
                            onClick={() => void handleOpenVlc(src, variant)}
                            className="neu-btn inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] font-medium"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-[#A8B9D1]" />
                            VLC
                          </button>
                        )}
                        {variant.isDownloadable && variant.downloadUrl && (
                          <button
                            onClick={() => void handleDownload(variant)}
                            className="neu-btn inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] font-medium"
                          >
                            <Download className="h-3.5 w-3.5 text-[#A8B9D1]" />
                            Download
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="neu-recessed flex items-start gap-3 rounded-[20px] p-5 text-[14px] text-[#D4AD76]">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <div className="font-semibold">
                No Authorized Playable Source Available
                {selectedEpisode
                  ? ` for S${selectedEpisode.season}E${selectedEpisode.episode} (${selectedEpisode.title})`
                  : ''}
              </div>
              <p className="mt-1 text-[13px] text-[#A0A5AD]">
                {resolution?.fallbackRecommendation ||
                  'Metadata was retrieved, but no enabled provider has an authorized playable stream for this title.'}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* TV Series Seasons & Episodes */}
      {detail.seasons && detail.seasons.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[22px] font-semibold tracking-tight text-[#F0F1F3]">
              Seasons & Episodes
            </h2>
            <select
              value={selectedSeason}
              onChange={(e) => setSelectedSeason(Number(e.target.value))}
              className="neu-recessed rounded-[12px] px-4 py-2 text-[13px] font-medium text-[#F0F1F3] focus:outline-none"
            >
              {detail.seasons.map((s) => (
                <option key={s.id} value={s.seasonNumber}>
                  {s.title} ({s.episodeCount} episodes)
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {activeSeasonObj?.episodes.map((ep) => (
              <button
                key={ep.id}
                onClick={() =>
                  void handleEpisodeSelect(ep.seasonNumber, ep.episodeNumber, ep.id, ep.title)
                }
                className={`group flex cursor-pointer gap-4 rounded-[16px] p-3.5 text-left transition-all ${
                  selectedEpisode?.id === ep.id
                    ? 'neu-pressed ring-1 ring-[#A8B9D1]/40'
                    : 'neu-raised hover:bg-[#272C33] hover:ring-1 hover:ring-[#A8B9D1]/30'
                }`}
              >
                {ep.stillUrl && (
                  <div className="relative h-22 w-36 shrink-0 overflow-hidden rounded-[10px] bg-[#14161A]">
                    <img
                      src={ep.stillUrl}
                      alt={ep.title}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-[#0B0C0E]/50 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                      <Play className="h-6 w-6 fill-[#F0F1F3] text-[#F0F1F3]" />
                    </div>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#A8B9D1]">
                    <span>
                      S{String(ep.seasonNumber).padStart(2, '0')}E
                      {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    {ep.runtimeMinutes && (
                      <span className="text-[#707782]">{ep.runtimeMinutes}m</span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[15px] font-semibold text-[#F0F1F3]">
                    {ep.title}
                  </div>
                  {ep.overview && (
                    <p className="mt-1 line-clamp-2 text-[12px] text-[#A0A5AD]">{ep.overview}</p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Cast */}
      {detail.cast.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-[22px] font-semibold tracking-tight text-[#F0F1F3]">Cast</h2>
          <div className="flex gap-4 overflow-x-auto pb-3">
            {detail.cast.map((person) => (
              <div
                key={person.id}
                className="neu-raised w-36 shrink-0 rounded-[16px] p-2.5 text-center"
              >
                <CastAvatar name={person.name} profileUrl={person.profileUrl} />
                <div className="mt-2 truncate text-[13px] font-semibold text-[#F0F1F3]">
                  {person.name}
                </div>
                {person.character && (
                  <div className="truncate text-[11px] text-[#707782]">{person.character}</div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {detail.similar.length > 0 && (
        <MediaRow title="Similar Titles" items={detail.similar} />
      )}

      {/* Source Resolution Diagnostic Panel */}
      {resolution && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#A0A5AD]">
            <Server className="h-4 w-4 text-[#A8B9D1]" />
            Technical Source Diagnostics
          </div>
          <div className="neu-recessed overflow-x-auto rounded-[20px] p-2">
            <table className="w-full text-left text-[12px]">
              <thead className="text-[#707782]">
                <tr>
                  <th className="px-4 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">Availability</th>
                  <th className="px-4 py-2.5">Format</th>
                  <th className="px-4 py-2.5">Resolution</th>
                  <th className="px-4 py-2.5">Latency</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] text-[#A0A5AD]">
                {resolution.diagnostics.map((d) => (
                  <tr key={d.providerId}>
                    <td className="px-4 py-2.5 font-medium text-[#F0F1F3]">{d.providerName}</td>
                    <td className="px-4 py-2.5">
                      {d.available ? (
                        <span className="inline-flex items-center gap-1 text-[#80B89B]">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Available
                        </span>
                      ) : d.status === 'not_configured' ? (
                        <span className="inline-flex items-center gap-1 text-[#707782]">
                          <XCircle className="h-3.5 w-3.5" /> Not Configured
                        </span>
                      ) : d.status === 'disabled' ? (
                        <span className="inline-flex items-center gap-1 text-[#707782]">
                          <XCircle className="h-3.5 w-3.5" /> Disabled
                        </span>
                      ) : d.status === 'rejected' ? (
                        <span className="inline-flex items-center gap-1 text-[#D4AD76]">
                          <AlertCircle className="h-3.5 w-3.5" /> Rejected
                        </span>
                      ) : d.status === 'error' ? (
                        <span className="inline-flex items-center gap-1 text-[#CE8585]">
                          <XCircle className="h-3.5 w-3.5" /> Error
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#707782]">
                          <XCircle className="h-3.5 w-3.5" /> No Match
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 uppercase">{d.resourceFormat || '—'}</td>
                    <td className="px-4 py-2.5">{d.resolution || '—'}</td>
                    <td className="px-4 py-2.5">{d.latencyMs ? `${d.latencyMs}ms` : '—'}</td>
                    <td className="px-4 py-2.5 text-[#707782]">{d.failureReason || 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </motion.div>
  );
}
