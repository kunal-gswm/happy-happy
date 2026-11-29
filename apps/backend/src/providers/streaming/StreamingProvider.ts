import type { PlayableSource, ProviderDiagnostic } from '@happy-happy/shared';
import type { MediaProviderAdapter, MediaSourceQuery } from '../../services/ProviderRegistry.js';

export interface IStreamingProvider {
  readonly id: string;
  readonly name: string;
  readonly type: PlayableSource['providerType'];
  enabled: boolean;
  priority: number;
  timeoutMs: number;
  maxRetries: number;
  trustedLocal: boolean;

  init?(): Promise<void>;
  shutdown?(): Promise<void>;
  healthCheck(): Promise<{ healthy: boolean; latencyMs: number; message?: string }>;
  resolveMovie(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }>;
  resolveEpisode(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }>;
}

export class AdapterStreamingProvider implements IStreamingProvider {
  timeoutMs: number;
  maxRetries: number;
  trustedLocal: boolean;

  constructor(
    private readonly adapter: MediaProviderAdapter,
    opts: { timeoutMs?: number; maxRetries?: number; trustedLocal?: boolean } = {}
  ) {
    this.timeoutMs = opts.timeoutMs ?? adapter.timeoutMs ?? 8000;
    this.maxRetries = opts.maxRetries ?? 1;
    this.trustedLocal = opts.trustedLocal ?? false;
  }

  get id(): string {
    return this.adapter.id;
  }

  get name(): string {
    return this.adapter.name;
  }

  get type(): PlayableSource['providerType'] {
    return this.adapter.type;
  }

  get enabled(): boolean {
    return this.adapter.enabled;
  }

  set enabled(val: boolean) {
    this.adapter.enabled = val;
  }

  get priority(): number {
    return this.adapter.priority;
  }

  set priority(val: number) {
    this.adapter.priority = val;
  }

  async healthCheck(): Promise<{ healthy: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    if (this.adapter.healthCheck) {
      const res = await this.adapter.healthCheck();
      return { ...res, latencyMs: Date.now() - start };
    }
    return { healthy: this.adapter.enabled, latencyMs: Date.now() - start };
  }

  async resolveMovie(query: MediaSourceQuery) {
    return this.adapter.resolveSources(query);
  }

  async resolveEpisode(query: MediaSourceQuery) {
    return this.adapter.resolveSources(query);
  }
}
