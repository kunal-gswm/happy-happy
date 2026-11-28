import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { localLibraryFolders, mediaFiles } from '@happy-happy/db';
import {
  isSupportedVideoExtension,
  parseMediaFilename,
  type ContentCategory,
  type LocalLibraryFolder,
  type LocalMediaFile,
  type VideoFormat,
  type VideoResolution,
} from '@happy-happy/shared';
import type { AppConfig } from '../config.js';
import { isPathWithinRoots } from '../security/pathGuard.js';
import { FFmpegService } from './FFmpegService.js';
import { MetadataService } from './MetadataService.js';

export class LibraryService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly ffmpeg: FFmpegService,
    private readonly metadata: MetadataService
  ) {}

  async listFolders(): Promise<LocalLibraryFolder[]> {
    const folders = await this.db
      .select()
      .from(localLibraryFolders)
      .orderBy(desc(localLibraryFolders.createdAt));

    const files = await this.db.select({ folderId: mediaFiles.folderId }).from(mediaFiles);
    const counts = new Map<string, number>();
    for (const f of files) {
      counts.set(f.folderId, (counts.get(f.folderId) || 0) + 1);
    }

    return folders.map((folder) => ({
      id: folder.id,
      path: folder.path,
      label: folder.label,
      category: (folder.category as ContentCategory) || 'movie',
      lastScannedAt: folder.lastScannedAt?.toISOString(),
      itemCount: counts.get(folder.id) || 0,
    }));
  }

  async addFolder(
    folderPath: string,
    label?: string,
    category: ContentCategory = 'movie',
    userId?: string
  ): Promise<LocalLibraryFolder> {
    const resolved = path.resolve(folderPath);
    if (
      this.config.allowedLibraryRoots.length > 0 &&
      !isPathWithinRoots(resolved, [...this.config.allowedLibraryRoots, this.config.downloadsDir])
    ) {
      throw new Error('Folder path is outside ALLOWED_LIBRARY_ROOTS');
    }

    const stat = await fs.stat(resolved);
    if (!stat.isDirectory()) {
      throw new Error('Provided path is not a directory');
    }

    const id = crypto.randomUUID();
    const folderLabel = label?.trim() || path.basename(resolved);
    await this.db.insert(localLibraryFolders).values({
      id,
      userId: userId ?? null,
      path: resolved,
      label: folderLabel,
      category,
    });

    await this.scanFolder(id);
    const all = await this.listFolders();
    return all.find((f) => f.id === id)!;
  }

  async removeFolder(folderId: string): Promise<void> {
    await this.db.delete(localLibraryFolders).where(eq(localLibraryFolders.id, folderId));
  }

  async scanFolder(folderId: string): Promise<{ added: number; skipped: number }> {
    const rows = await this.db
      .select()
      .from(localLibraryFolders)
      .where(eq(localLibraryFolders.id, folderId))
      .limit(1);

    const folder = rows[0];
    if (!folder) throw new Error('Library folder not found');

    const discoveredPaths: string[] = [];
    const walk = async (dir: string) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && isSupportedVideoExtension(entry.name)) {
          discoveredPaths.push(full);
        }
      }
    };

    await walk(folder.path);

    let added = 0;
    let skipped = 0;
    const { ffprobe } = await this.ffmpeg.checkAvailability();

    for (const filePath of discoveredPaths) {
      const existing = await this.db
        .select({ id: mediaFiles.id })
        .from(mediaFiles)
        .where(eq(mediaFiles.filePath, filePath))
        .limit(1);

      if (existing.length > 0) {
        skipped++;
        continue;
      }

      const stat = await fs.stat(filePath);
      const parsed = parseMediaFilename(filePath);
      let probeData: Record<string, unknown> = {};
      let durationSeconds: number | undefined;
      let resolution = parsed.resolution;
      let videoCodec: string | undefined;
      let audioCodec = parsed.audioCodec as string | undefined;

      if (ffprobe) {
        try {
          const probe = await this.ffmpeg.probeFile(filePath);
          durationSeconds = probe.durationSeconds;
          resolution = probe.resolution ?? resolution;
          videoCodec = probe.videoCodec;
          audioCodec = probe.audioCodec ?? audioCodec;
          probeData = probe as unknown as Record<string, unknown>;
        } catch {
          // Continue with filename-parsed metadata
        }
      }

      // Attempt best-effort metadata match for poster
      let matchedMediaId: string | undefined;
      let posterUrl: string | undefined;
      try {
        const searchHits = await this.metadata.searchAll(parsed.title, parsed.category);
        if (searchHits[0]) {
          matchedMediaId = searchHits[0].id;
          posterUrl =
            searchHits[0].artwork.posterOriginal ||
            searchHits[0].artwork.posterW500 ||
            searchHits[0].artwork.posterW342;
        }
      } catch {
        // Offline or metadata timeout is non-fatal
      }

      await this.db.insert(mediaFiles).values({
        id: crypto.randomUUID(),
        folderId: folder.id,
        filePath,
        fileName: path.basename(filePath),
        parsedTitle: parsed.title,
        parsedYear: parsed.year ?? null,
        seasonNumber: parsed.seasonNumber ?? null,
        episodeNumber: parsed.episodeNumber ?? null,
        category: parsed.category || folder.category,
        fileSizeBytes: stat.size,
        durationSeconds: durationSeconds ?? null,
        resolution: resolution ?? null,
        videoCodec: videoCodec ?? null,
        audioCodec: audioCodec ?? null,
        format: parsed.format,
        matchedMediaId: matchedMediaId ?? null,
        posterUrl: posterUrl ?? null,
        probeJson: probeData,
      });
      added++;
    }

    await this.db
      .update(localLibraryFolders)
      .set({ lastScannedAt: new Date() })
      .where(eq(localLibraryFolders.id, folder.id));

    return { added, skipped };
  }

  async listFiles(): Promise<LocalMediaFile[]> {
    const rows = await this.db.select().from(mediaFiles).orderBy(desc(mediaFiles.createdAt));
    return rows.map((r) => {
      const probe = (r.probeJson || {}) as {
        audioTracks?: LocalMediaFile['audioTracks'];
        chapters?: LocalMediaFile['chapters'];
        bitrateKbps?: number;
        hdrFormat?: LocalMediaFile['hdrFormat'];
      };
      return {
        id: r.id,
        folderId: r.folderId,
        filePath: r.filePath,
        fileName: r.fileName,
        parsedTitle: r.parsedTitle,
        parsedYear: r.parsedYear ?? undefined,
        seasonNumber: r.seasonNumber ?? undefined,
        episodeNumber: r.episodeNumber ?? undefined,
        category: (r.category as ContentCategory) || 'movie',
        fileSizeBytes: r.fileSizeBytes,
        durationSeconds: r.durationSeconds ?? undefined,
        resolution: (r.resolution as VideoResolution) ?? undefined,
        videoCodec: r.videoCodec ?? undefined,
        audioCodec: r.audioCodec ?? undefined,
        bitrateKbps: probe.bitrateKbps,
        hdrFormat: probe.hdrFormat,
        format: (r.format as VideoFormat) || 'other',
        matchedMediaId: r.matchedMediaId ?? undefined,
        posterUrl: r.posterUrl ?? undefined,
        subtitleTracks: [],
        audioTracks: probe.audioTracks || [],
        chapters: probe.chapters || [],
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  async getFileById(id: string) {
    const rows = await this.db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async getDiskStats(): Promise<{ totalBytes: number; fileCount: number }> {
    const rows = await this.db
      .select({ size: mediaFiles.fileSizeBytes })
      .from(mediaFiles);
    return {
      totalBytes: rows.reduce((sum, r) => sum + (r.size || 0), 0),
      fileCount: rows.length,
    };
  }
}
