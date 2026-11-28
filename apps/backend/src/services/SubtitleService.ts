import { assertSafeRemoteUrl } from '../security/ssrfGuard.js';

export function convertSrtToVtt(srtContent: string): string {
  const normalized = srtContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const lines = normalized.split('\n');
  const out: string[] = ['WEBVTT', ''];

  for (const line of lines) {
    // Convert SRT timestamps 00:01:23,456 --> 00:01:26,789 to VTT 00:01:23.456 --> 00:01:26.789
    if (/^\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/.test(line)) {
      out.push(line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'));
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

export class SubtitleService {
  async fetchAndNormalizeToVtt(remoteUrl: string, allowTrustedLocal = false): Promise<string> {
    let targetUrl: URL;
    if (allowTrustedLocal) {
      targetUrl = new URL(remoteUrl);
      if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
        throw new Error(`Unsupported subtitle protocol: ${targetUrl.protocol}`);
      }
    } else {
      targetUrl = await assertSafeRemoteUrl(remoteUrl);
    }
    const res = await fetch(targetUrl.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Subtitle fetch failed with HTTP ${res.status}`);
    }
    const text = await res.text();
    if (text.trimStart().startsWith('WEBVTT')) {
      return text;
    }
    return convertSrtToVtt(text);
  }
}
