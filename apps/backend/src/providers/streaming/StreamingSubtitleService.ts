import type { SubtitleTrack } from '@happy-happy/shared';
import { SubtitleService } from '../../services/SubtitleService.js';

export class StreamingSubtitleService {
  constructor(private readonly baseSubtitleService = new SubtitleService()) {}

  normalizeTracks(tracks: SubtitleTrack[]): SubtitleTrack[] {
    const seen = new Set<string>();
    const out: SubtitleTrack[] = [];
    for (const t of tracks) {
      if (!t.url || seen.has(t.url)) continue;
      seen.add(t.url);
      const isProxied = t.url.startsWith('/api/subtitles/proxy');
      out.push({
        ...t,
        url: isProxied ? t.url : `/api/subtitles/proxy?url=${encodeURIComponent(t.url)}`,
      });
    }
    return out;
  }

  async fetchVtt(remoteUrl: string, allowTrustedLocal = false): Promise<string> {
    return this.baseSubtitleService.fetchAndNormalizeToVtt(remoteUrl, allowTrustedLocal);
  }
}
