import { eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { userPreferences } from '@happy-happy/db';
import type { UserPreferences, VideoResolution } from '@happy-happy/shared';

const DEFAULT_PREFS: UserPreferences = {
  preferredPlayer: 'internal',
  preferredQuality: 'auto',
  preferredLanguage: 'en',
  subtitleFontSize: 20,
  subtitleColor: '#FFFFFF',
  subtitleBgOpacity: 0.6,
  subtitleDelayMs: 0,
  autoPlayNextEpisode: true,
  maxConcurrentDownloads: 3,
  reducedMotion: false,
};

export class UserPreferencesService {
  constructor(private readonly db: Database) {}

  async getPreferences(userId: string): Promise<UserPreferences> {
    const rows = await this.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      await this.db.insert(userPreferences).values({ userId }).onConflictDoNothing();
      return { ...DEFAULT_PREFS };
    }

    return {
      preferredPlayer: (row.preferredPlayer as 'internal' | 'vlc') || 'internal',
      preferredQuality: (row.preferredQuality as VideoResolution | 'auto') || 'auto',
      preferredLanguage: row.preferredLanguage,
      subtitleFontSize: row.subtitleFontSize,
      subtitleColor: row.subtitleColor,
      subtitleBgOpacity: row.subtitleBgOpacity,
      subtitleDelayMs: row.subtitleDelayMs,
      autoPlayNextEpisode: row.autoPlayNextEpisode,
      maxConcurrentDownloads: row.maxConcurrentDownloads,
      reducedMotion: row.reducedMotion,
      vlcExecutablePath: row.vlcExecutablePath ?? undefined,
    };
  }

  async updatePreferences(
    userId: string,
    patch: Partial<UserPreferences>
  ): Promise<UserPreferences> {
    await this.getPreferences(userId);

    await this.db
      .update(userPreferences)
      .set({
        ...(patch.preferredPlayer !== undefined && { preferredPlayer: patch.preferredPlayer }),
        ...(patch.preferredQuality !== undefined && { preferredQuality: patch.preferredQuality }),
        ...(patch.preferredLanguage !== undefined && { preferredLanguage: patch.preferredLanguage }),
        ...(patch.subtitleFontSize !== undefined && { subtitleFontSize: patch.subtitleFontSize }),
        ...(patch.subtitleColor !== undefined && { subtitleColor: patch.subtitleColor }),
        ...(patch.subtitleBgOpacity !== undefined && { subtitleBgOpacity: patch.subtitleBgOpacity }),
        ...(patch.subtitleDelayMs !== undefined && { subtitleDelayMs: patch.subtitleDelayMs }),
        ...(patch.autoPlayNextEpisode !== undefined && {
          autoPlayNextEpisode: patch.autoPlayNextEpisode,
        }),
        ...(patch.maxConcurrentDownloads !== undefined && {
          maxConcurrentDownloads: Math.max(1, Math.min(8, patch.maxConcurrentDownloads)),
        }),
        ...(patch.reducedMotion !== undefined && { reducedMotion: patch.reducedMotion }),
        ...(patch.vlcExecutablePath !== undefined && {
          vlcExecutablePath: patch.vlcExecutablePath || null,
        }),
        updatedAt: new Date(),
      })
      .where(eq(userPreferences.userId, userId));

    return this.getPreferences(userId);
  }
}
