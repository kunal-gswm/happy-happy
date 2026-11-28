import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { downloads, localLibraryFolders } from '@happy-happy/db';
import type { DownloadJob, DownloadStatus, VideoFormat, VideoResolution } from '@happy-happy/shared';
import type { AppConfig } from '../config.js';
import { sanitizeFilename } from '../security/pathGuard.js';
import { assertSafeRemoteUrl } from '../security/ssrfGuard.js';
import { LibraryService } from './LibraryService.js';

interface ActiveTask {
  abortController: AbortController;
  speedBytesPerSec: number;
  etaSeconds: number | null;
}

export class DownloadService {
  private readonly activeTasks = new Map<string, ActiveTask>();
  private maxConcurrent = 3;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly libraryService: LibraryService
  ) {}

  async init(): Promise<void> {
    await fsp.mkdir(this.config.downloadsDir, { recursive: true });
    // Ensure a default Downloads library folder exists for auto-import
    const folders = await this.libraryService.listFolders();
    const hasDownloads = folders.some((f) => path.resolve(f.path) === this.config.downloadsDir);
    if (!hasDownloads) {
      await this.db
        .insert(localLibraryFolders)
        .values({
          id: 'folder:downloads',
          path: this.config.downloadsDir,
          label: 'Downloads',
          category: 'movie',
        })
        .onConflictDoNothing();
    }
  }

  setMaxConcurrent(n: number): void {
    this.maxConcurrent = Math.max(1, Math.min(8, n));
  }

  async listDownloads(): Promise<DownloadJob[]> {
    const rows = await this.db.select().from(downloads).orderBy(desc(downloads.createdAt));
    return rows.map((r) => {
      const task = this.activeTasks.get(r.id);
      const progressPercent =
        r.totalBytes > 0 ? Math.min(100, Math.round((r.downloadedBytes / r.totalBytes) * 100)) : 0;

      return {
        id: r.id,
        mediaId: r.mediaId,
        title: r.title,
        posterUrl: r.posterUrl ?? undefined,
        quality: (r.quality as VideoResolution) || 'original',
        format: (r.format as VideoFormat) || 'mp4',
        sourceUrl: r.sourceUrl,
        destinationPath: r.destinationPath,
        totalBytes: r.totalBytes,
        downloadedBytes: r.downloadedBytes,
        speedBytesPerSec: task?.speedBytesPerSec ?? 0,
        etaSeconds: task?.etaSeconds ?? null,
        progressPercent,
        status: r.status as DownloadStatus,
        supportsResume: r.supportsResume,
        errorMessage: r.errorMessage ?? undefined,
        importedToLibrary: r.importedToLibrary,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  async enqueueDownload(input: {
    userId?: string;
    mediaId: string;
    title: string;
    posterUrl?: string;
    quality: VideoResolution;
    format: VideoFormat;
    sourceUrl: string;
  }): Promise<DownloadJob> {
    await this.init();
    const safeUrl = await assertSafeRemoteUrl(input.sourceUrl);

    // Duplicate check
    const existing = await this.db
      .select()
      .from(downloads)
      .where(eq(downloads.sourceUrl, safeUrl.toString()));
    const activeDup = existing.find((d) =>
      ['queued', 'connecting', 'downloading', 'paused', 'completed'].includes(d.status)
    );
    if (activeDup) {
      const list = await this.listDownloads();
      return list.find((d) => d.id === activeDup.id)!;
    }

    const ext = input.format === 'other' ? 'mp4' : input.format;
    const safeName = `${sanitizeFilename(input.title)} [${input.quality}].${ext}`;
    const destPath = path.join(this.config.downloadsDir, safeName);

    const id = crypto.randomUUID();
    await this.db.insert(downloads).values({
      id,
      userId: input.userId ?? null,
      mediaId: input.mediaId,
      title: input.title,
      posterUrl: input.posterUrl ?? null,
      quality: input.quality,
      format: input.format,
      sourceUrl: safeUrl.toString(),
      destinationPath: destPath,
      totalBytes: 0,
      downloadedBytes: 0,
      status: 'queued',
      supportsResume: false,
    });

    void this.processQueue();
    const list = await this.listDownloads();
    return list.find((d) => d.id === id)!;
  }

  async pauseDownload(id: string): Promise<void> {
    const rows = await this.db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
    const current = rows[0];
    if (!current || ['completed', 'cancelled', 'failed'].includes(current.status)) {
      return;
    }
    const task = this.activeTasks.get(id);
    if (task) {
      task.abortController.abort('paused');
      this.activeTasks.delete(id);
    }
    await this.db
      .update(downloads)
      .set({ status: 'paused', updatedAt: new Date() })
      .where(eq(downloads.id, id));
  }

  async resumeDownload(id: string): Promise<void> {
    const rows = await this.db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw new Error('Download not found');

    await this.db
      .update(downloads)
      .set({ status: 'queued', errorMessage: null, updatedAt: new Date() })
      .where(eq(downloads.id, id));

    void this.processQueue();
  }

  async cancelDownload(id: string): Promise<void> {
    const task = this.activeTasks.get(id);
    if (task) {
      task.abortController.abort('cancelled');
      this.activeTasks.delete(id);
    }
    const rows = await this.db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
    const row = rows[0];
    if (row) {
      await fsp.rm(`${row.destinationPath}.part`, { force: true }).catch(() => {});
    }
    await this.db
      .update(downloads)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(downloads.id, id));
  }

  private async processQueue(): Promise<void> {
    if (this.activeTasks.size >= this.maxConcurrent) return;

    const queued = await this.db
      .select()
      .from(downloads)
      .where(eq(downloads.status, 'queued'))
      .limit(this.maxConcurrent - this.activeTasks.size);

    for (const job of queued) {
      if (this.activeTasks.has(job.id)) continue;
      void this.runDownload(job.id);
    }
  }

  private async runDownload(id: string): Promise<void> {
    const rows = await this.db.select().from(downloads).where(eq(downloads.id, id)).limit(1);
    const job = rows[0];
    if (!job) return;

    const abortController = new AbortController();
    const task: ActiveTask = {
      abortController,
      speedBytesPerSec: 0,
      etaSeconds: null,
    };
    this.activeTasks.set(id, task);

    const partPath = `${job.destinationPath}.part`;

    try {
      await this.db
        .update(downloads)
        .set({ status: 'connecting', errorMessage: null, updatedAt: new Date() })
        .where(eq(downloads.id, id));

      let existingBytes = 0;
      try {
        const stat = await fsp.stat(partPath);
        existingBytes = stat.size;
      } catch {
        existingBytes = 0;
      }

      const headers: Record<string, string> = {
        'User-Agent': 'HAPPY-HAPPY-Downloader/1.0',
      };
      if (existingBytes > 0) {
        headers['Range'] = `bytes=${existingBytes}-`;
      }

      const res = await fetch(job.sourceUrl, {
        headers,
        signal: abortController.signal,
      });

      if (!res.ok && res.status !== 206) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const isPartial = res.status === 206;
      const acceptRanges = res.headers.get('accept-ranges') || '';
      const supportsResume = isPartial || acceptRanges.toLowerCase().includes('bytes');

      const contentLength = Number(res.headers.get('content-length') || '0');
      const totalBytes = isPartial ? existingBytes + contentLength : contentLength;
      let downloadedBytes = isPartial ? existingBytes : 0;

      // Disk space check when totalBytes is known
      if (totalBytes > 0) {
        try {
          const fsStats = await fsp.statfs(this.config.downloadsDir);
          const freeBytes = fsStats.bavail * fsStats.bsize;
          if (freeBytes < totalBytes - downloadedBytes) {
            throw new Error('Insufficient disk space for download');
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('Insufficient disk space')) throw err;
        }
      }

      await this.db
        .update(downloads)
        .set({
          status: 'downloading',
          totalBytes,
          downloadedBytes,
          supportsResume,
          updatedAt: new Date(),
        })
        .where(eq(downloads.id, id));

      if (!res.body) throw new Error('Response body is empty');

      const writeStream = fs.createWriteStream(partPath, {
        flags: isPartial ? 'a' : 'w',
      });

      let lastTickTime = Date.now();
      let lastTickBytes = downloadedBytes;
      const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          nodeStream.destroy();
          writeStream.end();
          reject(new Error(String(abortController.signal.reason || 'aborted')));
        };
        abortController.signal.addEventListener('abort', onAbort, { once: true });

        nodeStream.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          const now = Date.now();
          if (now - lastTickTime >= 500) {
            const elapsedSec = (now - lastTickTime) / 1000;
            const speed = (downloadedBytes - lastTickBytes) / elapsedSec;
            task.speedBytesPerSec = Math.round(speed);
            task.etaSeconds =
              totalBytes > 0 && speed > 0
                ? Math.round((totalBytes - downloadedBytes) / speed)
                : null;
            lastTickTime = now;
            lastTickBytes = downloadedBytes;

            void this.db
              .update(downloads)
              .set({ downloadedBytes, updatedAt: new Date() })
              .where(eq(downloads.id, id));
          }
        });

        nodeStream.on('error', reject);
        writeStream.on('error', reject);
        writeStream.on('finish', () => {
          abortController.signal.removeEventListener('abort', onAbort);
          resolve();
        });
        nodeStream.pipe(writeStream);
      });

      // Verify & atomic rename
      await this.db
        .update(downloads)
        .set({ status: 'verifying', downloadedBytes, updatedAt: new Date() })
        .where(eq(downloads.id, id));

      const finalStat = await fsp.stat(partPath);
      if (totalBytes > 0 && finalStat.size !== totalBytes) {
        throw new Error(`Integrity check failed: expected ${totalBytes} bytes, got ${finalStat.size}`);
      }

      await fsp.rename(partPath, job.destinationPath);

      // Auto-import into local library
      let imported = false;
      try {
        await this.libraryService.scanFolder('folder:downloads');
        imported = true;
      } catch {
        imported = false;
      }

      await this.db
        .update(downloads)
        .set({
          status: 'completed',
          downloadedBytes: finalStat.size,
          totalBytes: totalBytes || finalStat.size,
          importedToLibrary: imported,
          updatedAt: new Date(),
        })
        .where(eq(downloads.id, id));
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Download failed';
      if (reason === 'paused' || reason === 'cancelled') {
        return;
      }
      await this.db
        .update(downloads)
        .set({
          status: 'failed',
          errorMessage: reason,
          updatedAt: new Date(),
        })
        .where(eq(downloads.id, id));
    } finally {
      this.activeTasks.delete(id);
      void this.processQueue();
    }
  }
}
