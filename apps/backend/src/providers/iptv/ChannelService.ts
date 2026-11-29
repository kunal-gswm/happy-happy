import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { iptvChannels, iptvPlaylists } from '@happy-happy/db';
import type { IptvChannelDto, PlayableSource } from '@happy-happy/shared';
import { AddonValidationService } from '../addons/AddonValidationService.js';
import type { EPGService } from './EPGService.js';

function toChannelDto(row: typeof iptvChannels.$inferSelect): IptvChannelDto {
  return {
    id: row.id,
    playlistId: row.playlistId,
    tvgId: row.tvgId ?? undefined,
    tvgName: row.tvgName ?? undefined,
    name: row.name,
    logoUrl: row.logoUrl ?? undefined,
    groupTitle: row.groupTitle,
    language: row.language ?? undefined,
    country: row.country ?? undefined,
    streamUrl: row.streamUrl,
    catchupMode: row.catchupMode ?? undefined,
    catchupSource: row.catchupSource ?? undefined,
    catchupDays: row.catchupDays ?? undefined,
    isFavorite: row.isFavorite,
    lastWatchedAt: row.lastWatchedAt?.toISOString(),
  };
}

export class ChannelService {
  private readonly validator = new AddonValidationService();

  constructor(
    private readonly db: Database,
    private readonly epgService: EPGService
  ) {}

  async listGroups(): Promise<Array<{ name: string; count: number }>> {
    const enabledPl = await this.db
      .select({ id: iptvPlaylists.id })
      .from(iptvPlaylists)
      .where(eq(iptvPlaylists.enabled, true));
    if (enabledPl.length === 0) return [];

    const rows = await this.db
      .select({
        name: iptvChannels.groupTitle,
        count: sql<number>`count(*)::int`,
      })
      .from(iptvChannels)
      .where(inArray(iptvChannels.playlistId, enabledPl.map((p) => p.id)))
      .groupBy(iptvChannels.groupTitle)
      .orderBy(asc(iptvChannels.groupTitle));

    return rows;
  }

  async listChannels(opts: {
    group?: string;
    search?: string;
    favoritesOnly?: boolean;
    recentOnly?: boolean;
    playlistId?: string;
    page?: number;
    limit?: number;
  } = {}): Promise<{ items: IptvChannelDto[]; total: number; page: number; limit: number }> {
    const enabledPl = await this.db
      .select({ id: iptvPlaylists.id })
      .from(iptvPlaylists)
      .where(eq(iptvPlaylists.enabled, true));
    if (enabledPl.length === 0) {
      return { items: [], total: 0, page: 1, limit: opts.limit ?? 100 };
    }

    const enabledIds = enabledPl.map((p) => p.id);
    const conditions = [inArray(iptvChannels.playlistId, enabledIds)];

    if (opts.playlistId) {
      conditions.push(eq(iptvChannels.playlistId, opts.playlistId));
    }
    if (opts.group && opts.group !== 'ALL') {
      conditions.push(eq(iptvChannels.groupTitle, opts.group));
    }
    if (opts.favoritesOnly) {
      conditions.push(eq(iptvChannels.isFavorite, true));
    }
    if (opts.recentOnly) {
      conditions.push(isNotNull(iptvChannels.lastWatchedAt));
    }
    if (opts.search?.trim()) {
      const q = `%${opts.search.trim()}%`;
      conditions.push(
        or(ilike(iptvChannels.name, q), ilike(iptvChannels.groupTitle, q), ilike(iptvChannels.tvgId, q))!
      );
    }

    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(200, Math.max(1, opts.limit ?? 100));
    const offset = (page - 1) * limit;

    const whereClause = and(...conditions);
    const [{ total }] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(iptvChannels)
      .where(whereClause);

    const rows = await this.db
      .select()
      .from(iptvChannels)
      .where(whereClause)
      .orderBy(
        opts.recentOnly ? desc(iptvChannels.lastWatchedAt) : asc(iptvChannels.sortOrder),
        asc(iptvChannels.name)
      )
      .limit(limit)
      .offset(offset);

    const dtos = rows.map(toChannelDto);
    const withEpg = await this.epgService.attachCurrentAndNext(dtos);
    return { items: withEpg, total, page, limit };
  }

  async getChannelById(id: string): Promise<IptvChannelDto | null> {
    const rows = await this.db.select().from(iptvChannels).where(eq(iptvChannels.id, id));
    if (!rows[0]) return null;
    const [withEpg] = await this.epgService.attachCurrentAndNext([toChannelDto(rows[0])]);
    return withEpg ?? null;
  }

  async toggleFavorite(id: string): Promise<{ isFavorite: boolean }> {
    const rows = await this.db.select().from(iptvChannels).where(eq(iptvChannels.id, id));
    const ch = rows[0];
    if (!ch) throw new Error('Channel not found');
    const next = !ch.isFavorite;
    await this.db.update(iptvChannels).set({ isFavorite: next }).where(eq(iptvChannels.id, id));
    return { isFavorite: next };
  }

  async markWatched(id: string): Promise<void> {
    await this.db
      .update(iptvChannels)
      .set({ lastWatchedAt: new Date() })
      .where(eq(iptvChannels.id, id));
  }

  async getChannelProxyContext(
    id: string
  ): Promise<{ trustedLocal: boolean; authHeaders?: Record<string, string> } | null> {
    const chRows = await this.db.select().from(iptvChannels).where(eq(iptvChannels.id, id));
    if (!chRows[0]) return null;
    const plRows = await this.db
      .select()
      .from(iptvPlaylists)
      .where(eq(iptvPlaylists.id, chRows[0].playlistId));
    if (!plRows[0] || !plRows[0].enabled) return null;
    return {
      trustedLocal: Boolean(plRows[0].trustedLocal),
      authHeaders: plRows[0].authHeadersJson ?? undefined,
    };
  }

  async buildPlayableSource(id: string): Promise<PlayableSource> {
    const ch = await this.getChannelById(id);
    if (!ch) throw new Error('Channel not found');

    const plRows = await this.db
      .select()
      .from(iptvPlaylists)
      .where(eq(iptvPlaylists.id, ch.playlistId));
    const trustedLocal = Boolean(plRows[0]?.trustedLocal);

    const safeUrl = await this.validator.validateEndpointUrl(ch.streamUrl, trustedLocal);
    const format = this.validator.detectFormatFromUrl(safeUrl.toString());
    if (format === 'dash') {
      throw new Error('MPEG-DASH live streams are not supported by the built-in player');
    }

    const effectiveFormat = format === 'other' ? 'hls' : format;
    const proxiedStreamUrl = `/api/iptv/stream-proxy?channelId=${encodeURIComponent(
      ch.id
    )}&url=${encodeURIComponent(safeUrl.toString())}`;

    return {
      id: `iptv-src-${ch.id}`,
      providerId: ch.playlistId,
      providerName: plRows[0]?.name ?? 'IPTV Playlist',
      providerType: 'custom',
      title: ch.name,
      matchedTitle: ch.currentProgram?.title || ch.name,
      matchConfidence: 1,
      licenseType: 'authorized',
      variants: [
        {
          id: `iptv-var-${ch.id}`,
          label: 'Live Stream',
          resolution: 'original',
          format: effectiveFormat,
          streamUrl: proxiedStreamUrl,
          isDownloadable: false,
          supportsRange: false,
          requiresTranscode: false,
        },
      ],
      subtitles: [],
      audioTracks: [],
      lastValidatedAt: new Date().toISOString(),
      available: true,
      isVlcCompatible: true,
      isLive: true,
    };
  }
}
