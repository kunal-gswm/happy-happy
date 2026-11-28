import { AddonManifestSchema, type AddonManifest } from './AddonTypes.js';
import { AddonValidationService } from './AddonValidationService.js';

export class AddonManifestService {
  constructor(private readonly validator: AddonValidationService) {}

  normalizeManifestUrl(inputUrl: string): { manifestUrl: string; baseUrl: string } {
    const trimmed = inputUrl.trim();
    const parsed = new URL(trimmed);
    let pathname = parsed.pathname.replace(/\/+$/, '');
    if (!pathname.endsWith('/manifest.json')) {
      pathname = `${pathname}/manifest.json`;
    }
    const manifestUrl = `${parsed.origin}${pathname}`;
    const baseUrl = manifestUrl.slice(0, -'/manifest.json'.length);
    return { manifestUrl, baseUrl };
  }

  async fetchManifest(
    manifestUrl: string,
    options: { trustedLocal?: boolean; headers?: Record<string, string> } = {}
  ): Promise<AddonManifest> {
    const raw = await this.validator.fetchJsonSafe<unknown>(manifestUrl, {
      trustedLocal: options.trustedLocal,
      timeoutMs: 5000,
      headers: options.headers,
    });
    const parsed = AddonManifestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`Invalid addon manifest: ${parsed.error.issues[0]?.message || 'schema mismatch'}`);
    }
    return parsed.data;
  }

  supportsResource(
    manifest: AddonManifest,
    resourceName: string,
    mediaType: string,
    id?: string
  ): boolean {
    const typeMatch = manifest.types.includes(mediaType);
    if (!typeMatch) return false;

    return manifest.resources.some((r) => {
      if (typeof r === 'string') {
        if (r !== resourceName) return false;
        if (id && manifest.idPrefixes?.length) {
          return manifest.idPrefixes.some((p) => id.startsWith(p));
        }
        return true;
      }
      if (r.name !== resourceName) return false;
      if (r.types && !r.types.includes(mediaType)) return false;
      const prefixes = r.idPrefixes ?? manifest.idPrefixes;
      if (id && prefixes?.length) {
        return prefixes.some((p) => id.startsWith(p));
      }
      return true;
    });
  }
}
