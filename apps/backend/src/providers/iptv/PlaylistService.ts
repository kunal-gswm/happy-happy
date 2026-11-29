import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { iptvChannels, iptvPlaylists } from '@happy-happy/db';
import type { IptvPlaylistDto } from '@happy-happy/shared';
import type { EPGService } from './EPGService.js';
import { IptvValidationService } from './IptvValidation.js';
import { parseM3U } from './M3UParser.js';

function toPlaylistDto(row: typeof iptvPlaylists.$inferSelect): IptvPlaylistDto {
  return {
    id: row.id,
    name: row.name,
    sourceType: row.sourceType === 'file' ? 'file' : 'url',
    sourceValue: row.sourceValue,
    epgUrl: row.epgUrl ?? undefined,
    trustedLocal: row.trustedLocal,
    enabled: row.enabled,
    hasAuth: Boolean(row.authHeadersJson && Object.keys(row.authHeadersJson).length > 0),
    channelCount: row.channelCount,
    lastRefreshedAt: row.lastRefreshedAt?.toISOString(),
    lastError: row.lastError ?? undefined,
  };
}

export class PlaylistService {
  constructor(
    private readonly db: Database,
    private readonly epgService: EPGService,
    private readonly validator = new IptvValidationService()
  ) {}

  async listPlaylists(): Promise<IptvPlaylistDto[]> {
    const rows = await this.db.select().from(iptvPlaylists);
    return rows.map(toPlaylistDto);
  }

  async addPlaylist(input: {
    name?: string;
    sourceType: 'url' | 'file';
    sourceValue: string;
    epgUrl?: string;
    trustedLocal?: boolean;
    authHeaders?: Record<string, string>;
  }): Promise<IptvPlaylistDto> {
    const trustedLocal = Boolean(input.trustedLocal);
    const trimmedVal = input.sourceValue.trim();
    if (input.sourceType === 'url') {
      await this.validator.validateUrl(trimmedVal, trustedLocal);
    }
    if (input.epgUrl) {
      await this.validator.validateUrl(input.epgUrl.trim(), trustedLocal);
    }

    const id = `pl:${crypto.createHash('sha1').update(`${input.sourceType}:${trimmedVal}`).digest('hex').slice(0, 12)}`;
    const displayName =
      input.name?.trim() ||
      (input.sourceType === 'url' ? new URL(trimmedVal).hostname : 'Local M3U Playlist');

    await this.db
      .insert(iptvPlaylists)
      .values({
        id,
        name: displayName,
        sourceType: input.sourceType,
        sourceValue: trimmedVal,
        authHeadersJson: input.authHeaders ?? null,
        epgUrl: input.epgUrl?.trim() || null,
        trustedLocal,
        enabled: true,
      })
      .onConflictDoUpdate({
        target: iptvPlaylists.id,
        set: {
          name: displayName,
          authHeadersJson: input.authHeaders ?? null,
          epgUrl: input.epgUrl?.trim() || null,
          trustedLocal,
          updatedAt: new Date(),
        },
      });

    return this.refreshPlaylist(id);
  }

  async refreshPlaylist(id: string): Promise<IptvPlaylistDto> {
    const rows = await this.db.select().from(iptvPlaylists).where(eq(iptvPlaylists.id, id));
    const pl = rows[0];
    if (!pl) throw new Error('IPTV playlist not found');

    try {
      const content =
        pl.sourceType === 'file'
          ? await this.validator.readLocalTextSafe(pl.sourceValue)
          : await this.validator.fetchTextSafe(pl.sourceValue, {
              trustedLocal: pl.trustedLocal,
              headers: pl.authHeadersJson ?? undefined,
            });

      const baseUrl = pl.sourceType === 'url' ? pl.sourceValue : undefined;
      const parsed = parseM3U(content, baseUrl);

      // Preserve user favorites and recently watched timestamps across refresh
      const existing = await this.db
        .select()
        .from(iptvChannels)
        .where(eq(iptvChannels.playlistId, id));
      const preserved = new Map<string, { isFavorite: boolean; lastWatchedAt: Date | null }>();
      for (const ch of existing) {
        preserved.set(ch.streamUrl, {
          isFavorite: ch.isFavorite,
          lastWatchedAt: ch.lastWatchedAt,
        });
      }

      await this.db.delete(iptvChannels).where(eq(iptvChannels.playlistId, id));

      const BATCH_SIZE = 400;
      for (let i = 0; i < parsed.channels.length; i += BATCH_SIZE) {
        const chunk = parsed.channels.slice(i, i + BATCH_SIZE).map((ch) => {
          const prev = preserved.get(ch.streamUrl);
          const chId = `ch:${crypto
            .createHash('sha1')
            .update(`${id}:${ch.streamUrl}`)
            .digest('hex')
            .slice(0, 14)}`;
          return {
            id: chId,
            playlistId: id,
            tvgId: ch.tvgId ?? null,
            tvgName: ch.tvgName ?? null,
            name: ch.name,
            logoUrl: ch.logoUrl ?? null,
            groupTitle: ch.groupTitle,
            language: ch.language ?? null,
            country: ch.country ?? null,
            streamUrl: ch.streamUrl,
            catchupMode: ch.catchupMode ?? null,
            catchupSource: ch.catchupSource ?? null,
            catchupDays: ch.catchupDays ?? null,
            isFavorite: prev?.isFavorite ?? false,
            lastWatchedAt: prev?.lastWatchedAt ?? null,
            sortOrder: ch.sortOrder,
          };
        });
        if (chunk.length > 0) {
          await this.db.insert(iptvChannels).values(chunk);
        }
      }

      const effectiveEpgUrl = pl.epgUrl || parsed.epgUrl;
      if (effectiveEpgUrl) {
        try {
          await this.epgService.addSource({
            name: `${pl.name} EPG`,
            sourceType: 'url',
            sourceValue: effectiveEpgUrl,
            trustedLocal: pl.trustedLocal,
          });
        } catch {
          // Non-fatal: playlist still loads even if linked EPG fails
        }
      }

      const now = new Date();
      await this.db
        .update(iptvPlaylists)
        .set({
          channelCount: parsed.channels.length,
          epgUrl: effectiveEpgUrl ?? null,
          lastRefreshedAt: now,
          lastError: null,
          updatedAt: now,
        })
        .where(eq(iptvPlaylists.id, id));

      const updated = await this.db.select().from(iptvPlaylists).where(eq(iptvPlaylists.id, id));
      return toPlaylistDto(updated[0]!);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Playlist refresh failed';
      await this.db
        .update(iptvPlaylists)
        .set({ lastError: msg, updatedAt: new Date() })
        .where(eq(iptvPlaylists.id, id));
      throw err;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    await this.db
      .update(iptvPlaylists)
      .set({ enabled, updatedAt: new Date() })
      .where(eq(iptvPlaylists.id, id));
  }

  async removePlaylist(id: string): Promise<void> {
    await this.db.delete(iptvPlaylists).where(eq(iptvPlaylists.id, id));
  }
}
