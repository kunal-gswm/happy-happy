import type {
  PlayableSource,
  ProviderDiagnostic,
  SourceResolutionResult,
} from '@happy-happy/shared';
import {
  ProviderRegistry,
  type MediaProviderAdapter,
  type MediaSourceQuery,
} from './ProviderRegistry.js';

const NEGATIVE_CACHE_TTL_MS = 60 * 1000;
const POSITIVE_CACHE_TTL_MS = 30 * 1000;

export class SourceResolver {
  private readonly negativeCache = new Map<
    string,
    { result: SourceResolutionResult; expiresAt: number }
  >();
  private readonly positiveCache = new Map<
    string,
    { result: SourceResolutionResult; expiresAt: number }
  >();

  constructor(private readonly registry: ProviderRegistry) {}

  invalidate(): void {
    this.negativeCache.clear();
    this.positiveCache.clear();
  }

  private buildCacheKey(query: MediaSourceQuery, enabledIds: string[]): string {
    return `${query.userId ?? 'anon'}:${query.mediaId}:${query.seasonNumber ?? ''}:${query.episodeNumber ?? ''}:${enabledIds.join(',')}`;
  }

  private async resolveWithTimeout(
    provider: MediaProviderAdapter,
    query: MediaSourceQuery
  ): Promise<{ sources: PlayableSource[]; diagnostic: ProviderDiagnostic }> {
    const timeoutMs = provider.timeoutMs ?? 8000;
    return Promise.race([
      provider.resolveSources(query),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Provider timed out after ${timeoutMs}ms`)), timeoutMs)
      ),
    ]);
  }

  async resolve(query: MediaSourceQuery): Promise<SourceResolutionResult> {
    const enabled = this.registry.getEnabledProviders();
    const key = this.buildCacheKey(
      query,
      enabled.map((p) => p.id).sort()
    );
    const cachedPos = this.positiveCache.get(key);
    if (cachedPos && Date.now() < cachedPos.expiresAt) {
      return cachedPos.result;
    }
    const cachedNeg = this.negativeCache.get(key);
    if (cachedNeg && Date.now() < cachedNeg.expiresAt) {
      return cachedNeg.result;
    }

    const MAX_CONCURRENT = 5;
    const results: Array<
      PromiseSettledResult<{ sources: PlayableSource[]; diagnostic: ProviderDiagnostic }>
    > = new Array(enabled.length);

    let nextIdx = 0;
    const worker = async () => {
      while (nextIdx < enabled.length) {
        const idx = nextIdx++;
        const provider = enabled[idx];
        try {
          const val = await this.resolveWithTimeout(provider, query);
          results[idx] = { status: 'fulfilled', value: val };
        } catch (reason) {
          results[idx] = { status: 'rejected', reason };
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT, enabled.length) }, () => worker())
    );

    const sources: PlayableSource[] = [];
    const diagnostics: ProviderDiagnostic[] = [];

    results.forEach((res, idx) => {
      const provider = enabled[idx];
      if (res.status === 'fulfilled') {
        const verified = res.value.sources.filter(
          (s) =>
            (!s.identityStatus || s.identityStatus === 'VERIFIED_MATCH') &&
            s.mediaIdentityVerified !== false
        );
        sources.push(...verified);
        const diag = res.value.diagnostic;
        diagnostics.push({
          ...diag,
          enabled: true,
          status: diag.status ?? (diag.available ? 'available' : diag.failureReason ? 'no_match' : 'no_match'),
        });
      } else {
        diagnostics.push({
          providerId: provider.id,
          providerName: provider.name,
          enabled: true,
          status: 'error',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: res.reason instanceof Error ? res.reason.message : 'Provider query failed',
        });
      }
    });

    // Include disabled / unconfigured providers accurately without querying them
    const enabledSet = new Set(enabled.map((p) => p.id));
    for (const meta of this.registry.listProviders()) {
      if (enabledSet.has(meta.id)) continue;
      const isNotConfigured = meta.id === 'jellyfin' || meta.type === 'jellyfin';
      diagnostics.push({
        providerId: meta.id,
        providerName: meta.name,
        enabled: false,
        status: isNotConfigured ? 'not_configured' : 'disabled',
        available: false,
        lastValidation: new Date().toISOString(),
        failureReason: isNotConfigured
          ? 'Not configured (connect your Jellyfin server in Settings)'
          : 'Disabled in Settings',
      });
    }

    sources.sort((a, b) => {
      if (a.providerType === 'local' && b.providerType !== 'local') return -1;
      if (b.providerType === 'local' && a.providerType !== 'local') return 1;
      return b.matchConfidence - a.matchConfidence;
    });

    let fallbackRecommendation: string | undefined;
    if (sources.length === 0) {
      const errorProviders = diagnostics.filter((d) => d.status === 'error');
      const unconfigured = diagnostics.filter((d) => d.status === 'not_configured' || d.status === 'disabled');
      const hasAddon = enabled.some((p) => p.id.startsWith('addon:'));
      if (errorProviders.length > 0) {
        fallbackRecommendation = `Provider error during resolution (${errorProviders.map((e) => e.providerName).join(', ')}). Check Technical Source Diagnostics below.`;
      } else if (!hasAddon && unconfigured.length > 0) {
        fallbackRecommendation = `No playable stream found across queried providers (${enabled.map((p) => p.name).join(', ')}). Connect Jellyfin, a Stremio-compatible Streaming Addon, or a Local Media folder in Settings.`;
      } else {
        fallbackRecommendation = `No playable source found across ${enabled.length} queried provider(s).`;
      }
    } else if (sources.every((s) => s.variants.every((v) => v.requiresTranscode))) {
      fallbackRecommendation =
        'Available sources use MKV or non-browser codecs. Remuxing/transcoding or external VLC playback is recommended.';
    }

    const result: SourceResolutionResult = {
      mediaId: query.mediaId,
      canonicalTitle: query.title,
      sources,
      diagnostics,
      fallbackRecommendation,
      resolvedAt: new Date().toISOString(),
    };

    if (sources.length === 0) {
      this.negativeCache.set(key, {
        result,
        expiresAt: Date.now() + NEGATIVE_CACHE_TTL_MS,
      });
      this.positiveCache.delete(key);
    } else {
      this.negativeCache.delete(key);
      this.positiveCache.set(key, {
        result,
        expiresAt: Date.now() + POSITIVE_CACHE_TTL_MS,
      });
    }

    return result;
  }
}
