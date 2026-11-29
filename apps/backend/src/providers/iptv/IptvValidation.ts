import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { AddonValidationService } from '../addons/AddonValidationService.js';

const MAX_IPTV_TEXT_BYTES = 15 * 1024 * 1024; // 15 MB cap for large M3U/XMLTV files
const ALLOWED_LOCAL_EXTS = new Set(['.m3u', '.m3u8', '.xml', '.xmltv']);

export class IptvValidationService {
  private readonly addonValidator = new AddonValidationService();

  async validateUrl(rawUrl: string, trustedLocal = false): Promise<URL> {
    return this.addonValidator.validateEndpointUrl(rawUrl, trustedLocal);
  }

  async fetchTextSafe(
    rawUrl: string,
    opts: { trustedLocal?: boolean; timeoutMs?: number; headers?: Record<string, string> } = {}
  ): Promise<string> {
    const trustedLocal = Boolean(opts.trustedLocal);
    const timeoutMs = opts.timeoutMs ?? 12000;
    let currentUrl = await this.validateUrl(rawUrl, trustedLocal);

    for (let hop = 0; hop <= 3; hop++) {
      const res = await fetch(currentUrl.toString(), {
        headers: {
          'User-Agent': 'HappyHappy-IPTV/1.0',
          ...(opts.headers || {}),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          throw new Error(`IPTV source returned redirect HTTP ${res.status} without Location`);
        }
        if (hop === 3) {
          throw new Error('IPTV source exceeded maximum redirect hops');
        }
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = await this.validateUrl(resolved, trustedLocal);
        continue;
      }

      if (!res.ok) {
        throw new Error(`IPTV source returned HTTP ${res.status}`);
      }

      const contentLength = res.headers.get('content-length');
      if (contentLength && Number(contentLength) > MAX_IPTV_TEXT_BYTES) {
        throw new Error('IPTV response exceeds 15MB size limit');
      }

      const rawBuf = Buffer.from(await res.arrayBuffer());
      const isGzip = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
      const decodedBuf = isGzip ? zlib.gunzipSync(rawBuf, { maxOutputLength: MAX_IPTV_TEXT_BYTES }) : rawBuf;
      if (decodedBuf.length > MAX_IPTV_TEXT_BYTES) {
        throw new Error('IPTV response exceeds 15MB size limit');
      }
      return decodedBuf.toString('utf8');
    }

    throw new Error('IPTV source exceeded maximum redirect hops');
  }

  async readLocalTextSafe(filePath: string): Promise<string> {
    const resolved = path.resolve(filePath.trim());
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_LOCAL_EXTS.has(ext)) {
      throw new Error(`Unsupported local IPTV/EPG file extension: ${ext || '(none)'}`);
    }
    const stat = await fsp.stat(resolved);
    if (!stat.isFile()) {
      throw new Error('Path is not a regular file');
    }
    if (stat.size > MAX_IPTV_TEXT_BYTES) {
      throw new Error('Local IPTV/EPG file exceeds 15MB size limit');
    }
    return fsp.readFile(resolved, 'utf8');
  }
}
