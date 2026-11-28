import type { MediaSummary } from '@happy-happy/shared';
import type { ConfiguredAddon } from './AddonTypes.js';
import { AddonValidationService } from './AddonValidationService.js';

interface AddonMetaItem {
  id: string;
  type: string;
  name: string;
  poster?: string;
  releaseInfo?: string;
  description?: string;
  genres?: string[];
}

export class AddonCatalogService {
  constructor(private readonly validator: AddonValidationService) {}

  async fetchCatalog(
    addon: ConfiguredAddon,
    type: string,
    catalogId: string,
    authHeaders?: Record<string, string>,
    extra?: Record<string, string | number>
  ): Promise<MediaSummary[]> {
    const extraEntries = Object.entries(extra || {}).filter(
      ([, v]) => v !== undefined && v !== null && String(v).trim() !== ''
    );
    const extraSegment =
      extraEntries.length > 0
        ? `/${extraEntries
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
            .join('&')}`
        : '';
    const url = `${addon.baseUrl}/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}${extraSegment}.json`;
    const data = await this.validator.fetchJsonSafe<{ metas?: AddonMetaItem[] }>(url, {
      trustedLocal: addon.trustedLocal,
      timeoutMs: 5000,
      headers: authHeaders,
    });

    return (data.metas || [])
      .filter((m) => m.id && m.name)
      .map((m) => {
        const yearMatch = m.releaseInfo?.match(/((?:19|20)\d{2})/);
        const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
        const imdbId = m.id.startsWith('tt') ? m.id : undefined;
        return {
          id: imdbId ? `imdb:${imdbId}` : `addon:${addon.id}:${m.id}`,
          title: m.name,
          category: type === 'series' ? 'series' : 'movie',
          releaseYear: year,
          overview: m.description,
          genres: m.genres || [],
          externalIds: imdbId ? { imdbId } : {},
          artwork: {
            posterOriginal: m.poster,
            posterW500: m.poster,
          },
          providerOrigin: imdbId ? 'imdb' : 'archive',
          hasPlayableSource: false,
          availabilityStatus: 'unavailable',
        };
      });
  }
}
