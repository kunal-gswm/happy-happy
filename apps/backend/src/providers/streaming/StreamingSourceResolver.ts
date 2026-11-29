import type { PlayableSource, ProviderDiagnostic } from '@happy-happy/shared';
import type { MediaSourceQuery } from '../../services/ProviderRegistry.js';
import type { StreamingHealthService } from './StreamingHealthService.js';
import type { IStreamingProvider } from './StreamingProvider.js';
import type { StreamingProviderRegistry } from './StreamingProviderRegistry.js';
import type { StreamingResolutionResult } from './StreamingTypes.js';

export class StreamingSourceResolver {
  constructor(
    private readonly registry: StreamingProviderRegistry,
    private readonly health: StreamingHealthService
  ) {}

  private async runWithTimeoutAndRetry(
    provider: IStreamingProvider,
    query: MediaSourceQuery
  ): Promise<{ sources: PlayableSource[]; diagnostic: ProviderDiagnostic }> {
    const isEpisode =
      query.seasonNumber !== undefined || query.episodeNumber !== undefined;
    const attempts = Math.max(1, provider.maxRetries + 1);
    let lastErr: unknown;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const t0 = Date.now();
      try {
        const res = await Promise.race([
          isEpisode ? provider.resolveEpisode(query) : provider.resolveMovie(query),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`Provider timed out after ${provider.timeoutMs}ms`)),
              provider.timeoutMs
            )
          ),
        ]);
        const latency = Date.now() - t0;
        if (res.diagnostic.available || res.sources.length > 0) {
          this.health.recordSuccess(provider, latency);
        }
        return res;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : 'Provider resolution failed';
        this.health.recordFailure(provider, msg, Date.now() - t0);
      }
    }

    const reason = lastErr instanceof Error ? lastErr.message : 'Provider failed after retries';
    return {
      sources: [],
      diagnostic: {
        providerId: provider.id,
        providerName: provider.name,
        available: false,
        lastValidation: new Date().toISOString(),
        failureReason: reason,
      },
    };
  }

  async resolve(query: MediaSourceQuery): Promise<StreamingResolutionResult> {
    const providers = this.registry.getAllProviders();
    const MAX_CONCURRENT = 5;
    const results: Array<{ sources: PlayableSource[]; diagnostic: ProviderDiagnostic }> =
      new Array(providers.length);

    let nextIdx = 0;
    const worker = async () => {
      while (nextIdx < providers.length) {
        const idx = nextIdx++;
        const provider = providers[idx]!;
        results[idx] = await this.runWithTimeoutAndRetry(provider, query);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT, providers.length) }, () => worker())
    );

    const sources: PlayableSource[] = [];
    const diagnostics: ProviderDiagnostic[] = [];
    const seenUrls = new Set<string>();

    for (const r of results) {
      diagnostics.push(r.diagnostic);
      for (const src of r.sources) {
        const dedupedVariants = src.variants.filter((v) => {
          if (seenUrls.has(v.streamUrl)) return false;
          seenUrls.add(v.streamUrl);
          return true;
        });
        if (dedupedVariants.length > 0) {
          sources.push({ ...src, variants: dedupedVariants });
        }
      }
    }

    return {
      sources,
      diagnostics,
      resolvedAt: new Date().toISOString(),
    };
  }
}
