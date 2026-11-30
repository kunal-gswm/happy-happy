/*
 * Adapted from truelockmc/streambert (v2.7.0) — src/utils/api.js (PLAYER_SOURCES pattern)
 * Copyright (C) truelockmc
 * Licensed under GNU General Public License v3.0 (GPL-3.0).
 *
 * Modifications for Happy Happy:
 * - Ported to TypeScript implementing Happy Happy's MediaProviderAdapter & IStreamingProvider.
 * - Requires explicit user-configured authorized URL templates; no unauthorized embed sites bundled.
 * - Enforces Happy Happy SSRF validation on generated URLs.
 */
import crypto from 'node:crypto';
import type { PlayableSource, ProviderDiagnostic } from '@happy-happy/shared';
import type { MediaProviderAdapter, MediaSourceQuery } from '../../services/ProviderRegistry.js';
import { AddonValidationService } from '../addons/AddonValidationService.js';

export interface StreambertSourceTemplate {
  id: string;
  name: string;
  enabled: boolean;
  trustedLocal: boolean;
  idType: 'imdb' | 'tmdb';
  movieUrlTemplate: string;
  tvUrlTemplate: string;
  langParam?: string;
  defaultLang?: string;
}

export class StreambertTemplateAdapter implements MediaProviderAdapter {
  readonly type: PlayableSource['providerType'] = 'custom';
  priority = 78;
  private readonly validator = new AddonValidationService();

  constructor(private readonly tpl: StreambertSourceTemplate) {}

  get id(): string {
    return this.tpl.id;
  }

  get name(): string {
    return `Streambert: ${this.tpl.name}`;
  }

  get enabled(): boolean {
    return this.tpl.enabled;
  }

  set enabled(v: boolean) {
    this.tpl.enabled = v;
  }

  private extractLookupId(query: MediaSourceQuery): string | null {
    if (this.tpl.idType === 'imdb') {
      if (query.imdbId) return query.imdbId;
      if (query.mediaId.startsWith('imdb:')) return query.mediaId.slice('imdb:'.length);
      return null;
    }
    if (query.mediaId.startsWith('tmdb:')) {
      return query.mediaId.split(':').pop() || null;
    }
    return null;
  }

  async resolveSources(query: MediaSourceQuery): Promise<{
    sources: PlayableSource[];
    diagnostic: ProviderDiagnostic;
  }> {
    const start = Date.now();
    const lookupId = this.extractLookupId(query);
    if (!lookupId) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: this.enabled,
          status: 'no_match',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: `No ${this.tpl.idType.toUpperCase()} identifier available for ${query.title}`,
          latencyMs: Date.now() - start,
        },
      };
    }

    const isTv = query.seasonNumber !== undefined && query.episodeNumber !== undefined;
    const rawTemplate = isTv ? this.tpl.tvUrlTemplate : this.tpl.movieUrlTemplate;
    let builtUrl = rawTemplate
      .replace(/\{id\}/g, encodeURIComponent(lookupId))
      .replace(/\{season\}/g, String(query.seasonNumber ?? 1))
      .replace(/\{episode\}/g, String(query.episodeNumber ?? 1));

    if (this.tpl.langParam && this.tpl.defaultLang) {
      const sep = builtUrl.includes('?') ? '&' : '?';
      builtUrl = `${builtUrl}${sep}${encodeURIComponent(this.tpl.langParam)}=${encodeURIComponent(this.tpl.defaultLang)}`;
    }

    try {
      const safeUrl = await this.validator.validateEndpointUrl(builtUrl, this.tpl.trustedLocal);
      const fmt = this.validator.detectFormatFromUrl(safeUrl.toString());
      const source: PlayableSource = {
        id: `sb-${crypto.createHash('md5').update(safeUrl.toString()).digest('hex').slice(0, 10)}`,
        providerId: this.id,
        providerName: this.name,
        providerType: 'custom',
        title: query.title,
        matchedTitle: query.title,
        matchConfidence: 0.9,
        licenseType: 'authorized',
        variants: [
          {
            id: `sb-var-${crypto.createHash('md5').update(safeUrl.toString()).digest('hex').slice(0, 8)}`,
            label: fmt === 'other' ? 'Streambert Embed / External' : `${fmt.toUpperCase()} Stream`,
            resolution: 'original',
            format: fmt,
            streamUrl: safeUrl.toString(),
            isDownloadable: fmt === 'mp4' || fmt === 'webm',
            supportsRange: fmt === 'mp4' || fmt === 'webm',
            requiresTranscode: false,
          },
        ],
        subtitles: [],
        audioTracks: [],
        lastValidatedAt: new Date().toISOString(),
        available: true,
        isVlcCompatible: fmt !== 'other',
      };

      return {
        sources: [source],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: this.enabled,
          status: 'available',
          resourceFormat: fmt,
          resolution: 'original',
          available: true,
          lastValidation: new Date().toISOString(),
          latencyMs: Date.now() - start,
        },
      };
    } catch (err) {
      return {
        sources: [],
        diagnostic: {
          providerId: this.id,
          providerName: this.name,
          enabled: this.enabled,
          status: 'error',
          available: false,
          lastValidation: new Date().toISOString(),
          failureReason: err instanceof Error ? err.message : 'Invalid template URL',
          latencyMs: Date.now() - start,
        },
      };
    }
  }
}
