import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertSafeRemoteUrl } from '../security/ssrfGuard.js';

export class ImageService {
  constructor(private readonly cacheDir: string) {}

  async init(): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
  }

  /**
   * Fetches and caches a remote image safely (SSRF-checked, size-bounded).
   */
  async getCachedImage(remoteUrl: string): Promise<{ buffer: Buffer; contentType: string }> {
    const safeUrl = await assertSafeRemoteUrl(remoteUrl);
    const hash = crypto.createHash('sha256').update(safeUrl.toString()).digest('hex');
    const dataPath = path.join(this.cacheDir, `${hash}.bin`);
    const metaPath = path.join(this.cacheDir, `${hash}.json`);

    try {
      const [buf, metaRaw] = await Promise.all([
        fs.readFile(dataPath),
        fs.readFile(metaPath, 'utf-8'),
      ]);
      const meta = JSON.parse(metaRaw) as { contentType: string };
      return { buffer: buf, contentType: meta.contentType || 'image/jpeg' };
    } catch {
      // Cache miss
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(safeUrl.toString(), { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Image fetch failed with status ${res.status}`);
      }
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        throw new Error('Remote resource is not an image');
      }
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > 10 * 1024 * 1024) {
        throw new Error('Image exceeds 10MB limit');
      }
      const buffer = Buffer.from(arrayBuf);
      await fs.mkdir(this.cacheDir, { recursive: true });
      await Promise.all([
        fs.writeFile(dataPath, buffer),
        fs.writeFile(metaPath, JSON.stringify({ contentType, url: safeUrl.toString() })),
      ]);
      return { buffer, contentType };
    } finally {
      clearTimeout(timer);
    }
  }
}
