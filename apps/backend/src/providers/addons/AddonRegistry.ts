import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Database } from '@happy-happy/db';
import { mediaProviders } from '@happy-happy/db';
import type { PlayableSource, ProviderDiagnostic } from '@happy-happy/shared';
import type {
  MediaProviderAdapter,
  MediaSourceQuery,
  ProviderRegistry,
} from '../../services/ProviderRegistry.js';
import { AddonCatalogService } from './AddonCatalogService.js';
import { AddonManifestService } from './AddonManifestService.js';
import { AddonStreamService } from './AddonStreamService.js';
import type { AddonManifest, ConfiguredAddon } from './AddonTypes.js';
import { AddonValidationService } from './AddonValidationService.js';

interface StoredAddonConfig {
  manifestUrl: string;
  baseUrl: string;
  trustedLocal: boolean;
  authHeaders?: Record<string, string>;
  manifest: AddonManifest;
  lastCheckedAt?: string;
  lastError?: string;
}

export class AddonRegistry {
  readonly validator = new AddonValidationService();
  readonly manifestService = new AddonManifestService(this.validator);
  readonly catalogService = new AddonCatalogService(this.validator);
  readonly streamService = new AddonStreamService(this.validator);

  private readonly addons = new Map<
    string,
    { addon: ConfiguredAddon; authHeaders?: Record<string, string> }
  >();
  private onInvalidate?: () => void;

  constructor(
    private readonly db: Database,
    private readonly providerRegistry: ProviderRegistry
  ) {}

  setOnInvalidate(cb: () => void): void {
    this.onInvalidate = cb;
  }

  async init(): Promise<void> {
    const rows = await this.db
      .select()
      .from(mediaProviders)
      .where(eq(mediaProviders.type, 'addon'));

    for (const row of rows) {
      const cfg = row.configJson as unknown as StoredAddonConfig;
      if (!cfg?.manifest || !cfg?.manifestUrl) continue;
      const addon: ConfiguredAddon = {
        id: row.id,
        name: row.name,
        manifestUrl: cfg.manifestUrl,
        baseUrl: cfg.baseUrl,
        enabled: row.enabled,
        priority: row.priority,
        trustedLocal: Boolean(cfg.trustedLocal),
        hasAuth: Boolean(cfg.authHeaders && Object.keys(cfg.authHeaders).length > 0),
        manifest: cfg.manifest,
        lastCheckedAt: cfg.lastCheckedAt,
        lastError: cfg.lastError,
      };
      this.addons.set(addon.id, { addon, authHeaders: cfg.authHeaders });
      this.syncAdapter(addon.id);
    }
  }

  private syncAdapter(addonId: string): void {
    const entry = this.addons.get(addonId);
    if (!entry) return;
    const { addon, authHeaders } = entry;

    const adapter: MediaProviderAdapter = {
      id: addon.id,
      name: addon.name,
      type: 'custom',
      enabled: addon.enabled,
      priority: addon.priority,
      timeoutMs: 6500,
      resolveSources: async (query: MediaSourceQuery): Promise<{
        sources: PlayableSource[];
        diagnostic: ProviderDiagnostic;
      }> => {
        const start = Date.now();
        const isSeries = query.seasonNumber !== undefined && query.episodeNumber !== undefined;
        const mediaType: 'movie' | 'series' = isSeries ? 'series' : 'movie';

        const imdbId =
          query.imdbId ||
          (query.mediaId.startsWith('imdb:') ? query.mediaId.slice('imdb:'.length) : undefined);

        if (!this.manifestService.supportsResource(addon.manifest, 'stream', mediaType, imdbId)) {
          return {
            sources: [],
            diagnostic: {
              providerId: addon.id,
              providerName: addon.name,
              available: false,
              lastValidation: new Date().toISOString(),
              failureReason: `Addon does not support ${mediaType} streams${imdbId ? ` for ${imdbId}` : ''}`,
              latencyMs: Date.now() - start,
            },
          };
        }

        if (!imdbId) {
          return {
            sources: [],
            diagnostic: {
              providerId: addon.id,
              providerName: addon.name,
              available: false,
              lastValidation: new Date().toISOString(),
              failureReason: 'No IMDb identifier available for addon stream lookup',
              latencyMs: Date.now() - start,
            },
          };
        }

        const lookupId = isSeries
          ? `${imdbId}:${query.seasonNumber}:${query.episodeNumber}`
          : imdbId;

        try {
          const { sources, skippedReasons } =
            await this.streamService.resolveStreamsWithDiagnostics(
              addon,
              mediaType,
              lookupId,
              query.title,
              authHeaders
            );

          const primary = sources[0]?.variants[0];
          return {
            sources,
            diagnostic: {
              providerId: addon.id,
              providerName: addon.name,
              resourceFormat: primary?.format,
              resolution: primary?.resolution,
              available: sources.length > 0,
              lastValidation: new Date().toISOString(),
              failureReason:
                sources.length === 0
                  ? skippedReasons.length > 0
                    ? `Skipped unsupported streams: ${skippedReasons.join(', ')}`
                    : 'Addon returned no playable streams'
                  : undefined,
              latencyMs: Date.now() - start,
            },
          };
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Addon request failed';
          addon.lastError = reason;
          addon.lastCheckedAt = new Date().toISOString();
          return {
            sources: [],
            diagnostic: {
              providerId: addon.id,
              providerName: addon.name,
              available: false,
              lastValidation: new Date().toISOString(),
              failureReason: reason,
              latencyMs: Date.now() - start,
            },
          };
        }
      },
    };

    this.providerRegistry.register(adapter);
  }

  listAddons(): ConfiguredAddon[] {
    return Array.from(this.addons.values())
      .map((e) => e.addon)
      .sort((a, b) => b.priority - a.priority);
  }

  async addAddon(input: {
    manifestUrl: string;
    trustedLocal?: boolean;
    authHeaders?: Record<string, string>;
  }): Promise<ConfiguredAddon> {
    const trustedLocal = Boolean(input.trustedLocal);
    const { manifestUrl, baseUrl } = this.manifestService.normalizeManifestUrl(input.manifestUrl);
    await this.validator.validateEndpointUrl(manifestUrl, trustedLocal);

    const manifest = await this.manifestService.fetchManifest(manifestUrl, {
      trustedLocal,
      headers: input.authHeaders,
    });

    const id = `addon:${crypto.createHash('sha1').update(manifestUrl).digest('hex').slice(0, 12)}`;
    const now = new Date().toISOString();
    const priority = 75;

    const storedCfg: StoredAddonConfig = {
      manifestUrl,
      baseUrl,
      trustedLocal,
      authHeaders: input.authHeaders,
      manifest,
      lastCheckedAt: now,
    };

    await this.db
      .insert(mediaProviders)
      .values({
        id,
        name: manifest.name,
        type: 'addon',
        enabled: true,
        priority,
        baseUrl,
        configJson: storedCfg as unknown as Record<string, unknown>,
      })
      .onConflictDoUpdate({
        target: mediaProviders.id,
        set: {
          name: manifest.name,
          baseUrl,
          configJson: storedCfg as unknown as Record<string, unknown>,
        },
      });

    const addon: ConfiguredAddon = {
      id,
      name: manifest.name,
      manifestUrl,
      baseUrl,
      enabled: true,
      priority,
      trustedLocal,
      hasAuth: Boolean(input.authHeaders && Object.keys(input.authHeaders).length > 0),
      manifest,
      lastCheckedAt: now,
    };

    this.addons.set(id, { addon, authHeaders: input.authHeaders });
    this.syncAdapter(id);
    this.streamService.invalidateAddon(id);
    this.onInvalidate?.();
    return addon;
  }

  async removeAddon(id: string): Promise<void> {
    this.addons.delete(id);
    this.providerRegistry.unregister?.(id);
    this.streamService.invalidateAddon(id);
    this.onInvalidate?.();
    await this.db.delete(mediaProviders).where(eq(mediaProviders.id, id));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const entry = this.addons.get(id);
    if (!entry) throw new Error('Addon not found');
    entry.addon.enabled = enabled;
    await this.providerRegistry.setProviderEnabled(id, enabled);
    this.streamService.invalidateAddon(id);
    this.onInvalidate?.();
  }

  async updatePriority(id: string, priority: number): Promise<void> {
    const entry = this.addons.get(id);
    if (!entry) throw new Error('Addon not found');
    entry.addon.priority = priority;
    this.syncAdapter(id);
    this.onInvalidate?.();
    await this.db.update(mediaProviders).set({ priority }).where(eq(mediaProviders.id, id));
  }

  async refreshManifest(id: string): Promise<ConfiguredAddon> {
    const entry = this.addons.get(id);
    if (!entry) throw new Error('Addon not found');
    const { addon, authHeaders } = entry;
    const manifest = await this.manifestService.fetchManifest(addon.manifestUrl, {
      trustedLocal: addon.trustedLocal,
      headers: authHeaders,
    });
    addon.manifest = manifest;
    addon.name = manifest.name;
    addon.lastCheckedAt = new Date().toISOString();
    addon.lastError = undefined;
    this.syncAdapter(id);
    this.streamService.invalidateAddon(id);
    this.onInvalidate?.();

    const storedCfg: StoredAddonConfig = {
      manifestUrl: addon.manifestUrl,
      baseUrl: addon.baseUrl,
      trustedLocal: addon.trustedLocal,
      authHeaders,
      manifest,
      lastCheckedAt: addon.lastCheckedAt,
    };
    await this.db
      .update(mediaProviders)
      .set({ name: manifest.name, configJson: storedCfg as unknown as Record<string, unknown> })
      .where(eq(mediaProviders.id, id));

    return addon;
  }

  async testConnectivity(id: string): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const entry = this.addons.get(id);
    if (!entry) throw new Error('Addon not found');
    const start = Date.now();
    try {
      await this.refreshManifest(id);
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      entry.addon.lastError = msg;
      entry.addon.lastCheckedAt = new Date().toISOString();
      return { ok: false, latencyMs: Date.now() - start, error: msg };
    }
  }
}
