import type { ProviderRegistry } from '../../services/ProviderRegistry.js';
import { AdapterStreamingProvider, type IStreamingProvider } from './StreamingProvider.js';
import type { StreamingProviderSettings } from './StreamingTypes.js';

export class StreamingProviderRegistry {
  private readonly customProviders = new Map<string, IStreamingProvider>();
  private readonly overrides = new Map<string, { timeoutMs?: number; maxRetries?: number }>();

  constructor(private readonly baseRegistry: ProviderRegistry) {}

  register(provider: IStreamingProvider): void {
    this.customProviders.set(provider.id, provider);
  }

  unregister(id: string): void {
    this.customProviders.delete(id);
  }

  async initAll(): Promise<void> {
    for (const p of this.getAllProviders()) {
      if (p.init) {
        await p.init().catch(() => {});
      }
    }
  }

  async shutdownAll(): Promise<void> {
    for (const p of this.getAllProviders()) {
      if (p.shutdown) {
        await p.shutdown().catch(() => {});
      }
    }
  }

  getAllProviders(): IStreamingProvider[] {
    const wrapped = this.baseRegistry
      .listProviders()
      .map((meta) => {
        const adapter = this.baseRegistry.getEnabledProviders().find((a) => a.id === meta.id);
        if (adapter) {
          const ov = this.overrides.get(meta.id);
          return new AdapterStreamingProvider(adapter, ov);
        }
        return null;
      })
      .filter((x): x is AdapterStreamingProvider => x !== null);

    const custom = Array.from(this.customProviders.values()).filter((p) => p.enabled);
    return [...wrapped, ...custom].sort((a, b) => b.priority - a.priority);
  }

  listSettings(): StreamingProviderSettings[] {
    const base = this.baseRegistry.listProviders().map((p) => {
      const ov = this.overrides.get(p.id);
      return {
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        priority: p.priority,
        timeoutMs: ov?.timeoutMs ?? 8000,
        maxRetries: ov?.maxRetries ?? 1,
        trustedLocal: false,
      };
    });
    const custom = Array.from(this.customProviders.values()).map((p) => ({
      id: p.id,
      name: p.name,
      enabled: p.enabled,
      priority: p.priority,
      timeoutMs: p.timeoutMs,
      maxRetries: p.maxRetries,
      trustedLocal: p.trustedLocal,
    }));
    return [...base, ...custom].sort((a, b) => b.priority - a.priority);
  }

  async updateProvider(
    id: string,
    patch: { enabled?: boolean; timeoutMs?: number; maxRetries?: number }
  ): Promise<void> {
    const custom = this.customProviders.get(id);
    if (custom) {
      if (patch.enabled !== undefined) custom.enabled = patch.enabled;
      if (patch.timeoutMs !== undefined) custom.timeoutMs = patch.timeoutMs;
      if (patch.maxRetries !== undefined) custom.maxRetries = patch.maxRetries;
      return;
    }
    if (patch.enabled !== undefined) {
      await this.baseRegistry.setProviderEnabled(id, patch.enabled);
    }
    if (patch.timeoutMs !== undefined || patch.maxRetries !== undefined) {
      const prev = this.overrides.get(id) ?? {};
      this.overrides.set(id, {
        timeoutMs: patch.timeoutMs ?? prev.timeoutMs,
        maxRetries: patch.maxRetries ?? prev.maxRetries,
      });
    }
  }
}
