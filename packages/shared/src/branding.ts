export interface BrandConfig {
  name: string;
  tagline: string;
  shortName: string;
  accentColor: string;
}

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  name: 'HAPPY HAPPY',
  tagline: 'Universal Media Streaming & Library Platform',
  shortName: 'HH',
  accentColor: '#E50914',
};

export function getBrandConfig(env?: Record<string, string | undefined>): BrandConfig {
  const appName = env?.VITE_APP_NAME || env?.APP_NAME || DEFAULT_BRAND_CONFIG.name;
  const tagline = env?.VITE_APP_TAGLINE || env?.APP_TAGLINE || DEFAULT_BRAND_CONFIG.tagline;
  return {
    ...DEFAULT_BRAND_CONFIG,
    name: appName,
    tagline,
    shortName: appName
      .split(/\s+/)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 3) || 'HH',
  };
}
