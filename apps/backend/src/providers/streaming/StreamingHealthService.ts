import type { StreamingProviderHealth } from './StreamingTypes.js';
import type { IStreamingProvider } from './StreamingProvider.js';

export class StreamingHealthService {
  private readonly statusMap = new Map<string, StreamingProviderHealth>();

  recordSuccess(provider: IStreamingProvider, latencyMs: number): void {
    this.statusMap.set(provider.id, {
      providerId: provider.id,
      providerName: provider.name,
      enabled: provider.enabled,
      healthy: true,
      lastCheckedAt: new Date().toISOString(),
      lastLatencyMs: latencyMs,
      consecutiveFailures: 0,
    });
  }

  recordFailure(provider: IStreamingProvider, error: string, latencyMs?: number): void {
    const prev = this.statusMap.get(provider.id);
    this.statusMap.set(provider.id, {
      providerId: provider.id,
      providerName: provider.name,
      enabled: provider.enabled,
      healthy: false,
      lastCheckedAt: new Date().toISOString(),
      lastLatencyMs: latencyMs,
      consecutiveFailures: (prev?.consecutiveFailures ?? 0) + 1,
      lastError: error,
    });
  }

  async checkAll(providers: IStreamingProvider[]): Promise<StreamingProviderHealth[]> {
    const results = await Promise.all(
      providers.map(async (p) => {
        if (!p.enabled) {
          return {
            providerId: p.id,
            providerName: p.name,
            enabled: false,
            healthy: false,
            lastCheckedAt: new Date().toISOString(),
            consecutiveFailures: this.statusMap.get(p.id)?.consecutiveFailures ?? 0,
            lastError: 'Provider disabled',
          } satisfies StreamingProviderHealth;
        }
        try {
          const check = await p.healthCheck();
          if (check.healthy) {
            this.recordSuccess(p, check.latencyMs);
          } else {
            this.recordFailure(p, check.message || 'Unhealthy', check.latencyMs);
          }
          return this.statusMap.get(p.id)!;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Health check failed';
          this.recordFailure(p, msg);
          return this.statusMap.get(p.id)!;
        }
      })
    );
    return results;
  }

  getAll(): StreamingProviderHealth[] {
    return Array.from(this.statusMap.values());
  }
}
