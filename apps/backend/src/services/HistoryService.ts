import crypto from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { watchHistory, watchProgress, watchlist } from '@happy-happy/db';
import type { MediaSummary, WatchProgressItem } from '@happy-happy/shared';

export class HistoryService {
  constructor(private readonly db: Database) {}

  async saveProgress(
    userId: string,
    input: {
      mediaId: string;
      episodeId?: string;
      title: string;
      posterUrl?: string;
      backdropUrl?: string;
      positionSeconds: number;
      durationSeconds: number;
    }
  ): Promise<WatchProgressItem> {
    const duration = Math.max(0, input.durationSeconds);
    const position = Math.max(0, input.positionSeconds);
    const progressPercent = duration > 0 ? Math.min(100, Math.round((position / duration) * 100)) : 0;
    const completed = duration > 0 && position / duration >= 0.92;
    const episodeKey = input.episodeId ?? '';

    const existing = await this.db
      .select()
      .from(watchProgress)
      .where(
        and(
          eq(watchProgress.userId, userId),
          eq(watchProgress.mediaId, input.mediaId),
          episodeKey ? eq(watchProgress.episodeId, episodeKey) : isNull(watchProgress.episodeId)
        )
      )
      .limit(1);

    if (existing[0]) {
      await this.db
        .update(watchProgress)
        .set({
          positionSeconds: position,
          durationSeconds: duration,
          completed,
          title: input.title,
          posterUrl: input.posterUrl ?? existing[0].posterUrl,
          backdropUrl: input.backdropUrl ?? existing[0].backdropUrl,
          updatedAt: new Date(),
        })
        .where(eq(watchProgress.id, existing[0].id));
    } else {
      await this.db.insert(watchProgress).values({
        id: crypto.randomUUID(),
        userId,
        mediaId: input.mediaId,
        episodeId: input.episodeId ?? null,
        title: input.title,
        posterUrl: input.posterUrl ?? null,
        backdropUrl: input.backdropUrl ?? null,
        positionSeconds: position,
        durationSeconds: duration,
        completed,
      });
    }

    // Record watch history entry
    await this.db.insert(watchHistory).values({
      id: crypto.randomUUID(),
      userId,
      mediaId: input.mediaId,
      episodeId: input.episodeId ?? null,
      title: input.title,
      posterUrl: input.posterUrl ?? null,
    });

    return {
      mediaId: input.mediaId,
      episodeId: input.episodeId,
      title: input.title,
      posterUrl: input.posterUrl,
      backdropUrl: input.backdropUrl,
      positionSeconds: position,
      durationSeconds: duration,
      progressPercent,
      completed,
      updatedAt: new Date().toISOString(),
    };
  }

  async getContinueWatching(userId: string, limit = 20): Promise<WatchProgressItem[]> {
    const rows = await this.db
      .select()
      .from(watchProgress)
      .where(and(eq(watchProgress.userId, userId), eq(watchProgress.completed, false)))
      .orderBy(desc(watchProgress.updatedAt))
      .limit(limit);

    return rows.map((r) => ({
      mediaId: r.mediaId,
      episodeId: r.episodeId ?? undefined,
      title: r.title,
      posterUrl: r.posterUrl ?? undefined,
      backdropUrl: r.backdropUrl ?? undefined,
      positionSeconds: r.positionSeconds,
      durationSeconds: r.durationSeconds,
      progressPercent:
        r.durationSeconds > 0
          ? Math.min(100, Math.round((r.positionSeconds / r.durationSeconds) * 100))
          : 0,
      completed: r.completed,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async getProgressForMedia(
    userId: string,
    mediaId: string,
    episodeId?: string
  ): Promise<WatchProgressItem | null> {
    const rows = await this.db
      .select()
      .from(watchProgress)
      .where(
        and(
          eq(watchProgress.userId, userId),
          eq(watchProgress.mediaId, mediaId),
          episodeId ? eq(watchProgress.episodeId, episodeId) : isNull(watchProgress.episodeId)
        )
      )
      .limit(1);

    const r = rows[0];
    if (!r) return null;
    return {
      mediaId: r.mediaId,
      episodeId: r.episodeId ?? undefined,
      title: r.title,
      posterUrl: r.posterUrl ?? undefined,
      backdropUrl: r.backdropUrl ?? undefined,
      positionSeconds: r.positionSeconds,
      durationSeconds: r.durationSeconds,
      progressPercent:
        r.durationSeconds > 0
          ? Math.min(100, Math.round((r.positionSeconds / r.durationSeconds) * 100))
          : 0,
      completed: r.completed,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async getWatchHistory(userId: string, limit = 40) {
    const rows = await this.db
      .select()
      .from(watchHistory)
      .where(eq(watchHistory.userId, userId))
      .orderBy(desc(watchHistory.watchedAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      mediaId: r.mediaId,
      episodeId: r.episodeId ?? undefined,
      title: r.title,
      posterUrl: r.posterUrl ?? undefined,
      watchedAt: r.watchedAt.toISOString(),
    }));
  }

  async addToWatchlist(userId: string, item: MediaSummary): Promise<void> {
    await this.db
      .insert(watchlist)
      .values({
        id: crypto.randomUUID(),
        userId,
        mediaId: item.id,
        title: item.title,
        category: item.category,
        posterUrl: item.artwork.posterOriginal || item.artwork.posterW500 || null,
        releaseYear: item.releaseYear ?? null,
        rating: item.rating ?? null,
      })
      .onConflictDoNothing();
  }

  async removeFromWatchlist(userId: string, mediaId: string): Promise<void> {
    await this.db
      .delete(watchlist)
      .where(and(eq(watchlist.userId, userId), eq(watchlist.mediaId, mediaId)));
  }

  async getWatchlist(userId: string): Promise<MediaSummary[]> {
    const rows = await this.db
      .select()
      .from(watchlist)
      .where(eq(watchlist.userId, userId))
      .orderBy(desc(watchlist.addedAt));

    return rows.map((r) => ({
      id: r.mediaId,
      title: r.title,
      category: (r.category as MediaSummary['category']) || 'movie',
      releaseYear: r.releaseYear ?? undefined,
      rating: r.rating ?? undefined,
      genres: [],
      externalIds: {},
      artwork: {
        posterOriginal: r.posterUrl ?? undefined,
        posterW500: r.posterUrl ?? undefined,
      },
      providerOrigin: r.mediaId.startsWith('tvmaze:')
        ? 'tvmaze'
        : r.mediaId.startsWith('anilist:')
          ? 'anilist'
          : r.mediaId.startsWith('archive:')
            ? 'archive'
            : r.mediaId.startsWith('local:')
              ? 'local'
              : 'tmdb',
      inWatchlist: true,
    }));
  }

  async isInWatchlist(userId: string, mediaId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: watchlist.id })
      .from(watchlist)
      .where(and(eq(watchlist.userId, userId), eq(watchlist.mediaId, mediaId)))
      .limit(1);
    return rows.length > 0;
  }
}
