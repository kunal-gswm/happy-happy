import type { VideoFormat, VideoResolution } from '@happy-happy/shared';
import { assertSafeRemoteUrl } from '../../security/ssrfGuard.js';

const MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MB

export class AddonValidationService {
  async validateEndpointUrl(rawUrl: string, trustedLocal: boolean): Promise<URL> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Invalid URL');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported protocol: ${parsed.protocol}`);
    }

    if (!trustedLocal) {
      return assertSafeRemoteUrl(rawUrl);
    }

    return parsed;
  }

  async fetchJsonSafe<T>(
    rawUrl: string,
    options: {
      trustedLocal?: boolean;
      timeoutMs?: number;
      headers?: Record<string, string>;
    } = {}
  ): Promise<T> {
    const trustedLocal = Boolean(options.trustedLocal);
    const safeUrl = await this.validateEndpointUrl(rawUrl, trustedLocal);
    const timeoutMs = options.timeoutMs ?? 5000;

    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Happy-Happy-Addon-Client/1.0',
        ...(options.headers || {}),
      },
    });

    // Validate final URL after redirects against SSRF
    if (res.url && res.url !== safeUrl.toString()) {
      await this.validateEndpointUrl(res.url, trustedLocal);
    }

    if (!res.ok) {
      throw new Error(`Addon returned HTTP ${res.status}`);
    }

    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_JSON_BYTES) {
      throw new Error('Addon response exceeds 2MB size limit');
    }

    const text = await res.text();
    if (Buffer.byteLength(text, 'utf-8') > MAX_JSON_BYTES) {
      throw new Error('Addon response exceeds 2MB size limit');
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error('Addon returned malformed JSON');
    }
  }

  detectFormatFromUrl(urlStr: string): VideoFormat {
    const lower = urlStr.split('?')[0].toLowerCase();
    if (lower.endsWith('.m3u8')) return 'hls';
    if (lower.endsWith('.mpd')) return 'dash';
    if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'mp4';
    if (lower.endsWith('.webm')) return 'webm';
    if (lower.endsWith('.mkv')) return 'mkv';
    if (lower.endsWith('.mov')) return 'mov';
    return 'other';
  }

  extractResolutionFromLabel(label: string): VideoResolution {
    const lower = label.toLowerCase();
    if (/\b(2160p|4k|uhd)\b/.test(lower)) return '2160p';
    if (/\b1440p\b/.test(lower)) return '1440p';
    if (/\b1080p\b/.test(lower)) return '1080p';
    if (/\b720p\b/.test(lower)) return '720p';
    if (/\b576p\b/.test(lower)) return '576p';
    if (/\b480p\b/.test(lower)) return '480p';
    return 'original';
  }
}
