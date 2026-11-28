import { z } from 'zod';

export const AddonResourceSchema = z.union([
  z.string(),
  z.object({
    name: z.string(),
    types: z.array(z.string()).optional(),
    idPrefixes: z.array(z.string()).optional(),
  }),
]);

export const AddonCatalogDefSchema = z.object({
  type: z.string(),
  id: z.string(),
  name: z.string().optional(),
});

export const AddonManifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string().optional(),
  logo: z.string().optional(),
  resources: z.array(AddonResourceSchema).min(1),
  types: z.array(z.string()).min(1),
  idPrefixes: z.array(z.string()).optional(),
  catalogs: z.array(AddonCatalogDefSchema).optional(),
});

export type AddonManifest = z.infer<typeof AddonManifestSchema>;

export interface AddonSubtitleItem {
  id?: string;
  url: string;
  lang: string;
}

export interface AddonStreamItem {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  externalUrl?: string;
  infoHash?: string;
  fileIdx?: number;
  ytId?: string;
  subtitles?: AddonSubtitleItem[];
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    proxyHeaders?: {
      request?: Record<string, string>;
    };
  };
}

export interface ConfiguredAddon {
  id: string;
  name: string;
  manifestUrl: string;
  baseUrl: string;
  enabled: boolean;
  priority: number;
  trustedLocal: boolean;
  hasAuth: boolean;
  manifest: AddonManifest;
  lastCheckedAt?: string;
  lastError?: string;
}
