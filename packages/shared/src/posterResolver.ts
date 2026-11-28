import { DEFAULT_BRAND_CONFIG } from './branding.js';
import type { ArtworkSet } from './types.js';

/**
 * Generates a crisp branded SVG placeholder poster (never stretches low-res artwork).
 */
export function generateBrandedPlaceholderDataUrl(
  title: string,
  brandName = DEFAULT_BRAND_CONFIG.name
): string {
  const safeTitle = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .slice(0, 42);
  const safeBrand = brandName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="750" viewBox="0 0 500 750">
  <rect width="500" height="750" fill="#141418"/>
  <rect x="20" y="20" width="460" height="710" rx="12" fill="none" stroke="#2A2A32" stroke-width="2"/>
  <text x="250" y="340" text-anchor="middle" fill="#E50914" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" letter-spacing="4">${safeBrand}</text>
  <text x="250" y="390" text-anchor="middle" fill="#E4E4E7" font-family="system-ui, -apple-system, sans-serif" font-size="20" font-weight="600">${safeTitle}</text>
</svg>`;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

/**
 * Poster priority:
 * 1. Original high-resolution poster
 * 2. TMDB w500
 * 3. TMDB w342
 * 4. Locally cached image
 * 5. Generated branded placeholder
 */
export function resolvePosterUrl(
  artwork: ArtworkSet | undefined,
  title: string,
  preferVariant: 'original' | 'w500' | 'w342' = 'w500'
): string {
  if (!artwork) {
    return generateBrandedPlaceholderDataUrl(title);
  }

  const ordered =
    preferVariant === 'original'
      ? [artwork.posterOriginal, artwork.posterW500, artwork.posterW342, artwork.posterCached]
      : preferVariant === 'w500'
        ? [artwork.posterOriginal, artwork.posterW500, artwork.posterW342, artwork.posterCached]
        : [artwork.posterW342, artwork.posterW500, artwork.posterOriginal, artwork.posterCached];

  for (const candidate of ordered) {
    if (
      candidate &&
      candidate.trim().length > 0 &&
      (candidate.startsWith('https://') ||
        candidate.startsWith('http://') ||
        candidate.startsWith('data:image/'))
    ) {
      return candidate;
    }
  }

  return generateBrandedPlaceholderDataUrl(title);
}

export function resolveBackdropUrl(artwork: ArtworkSet | undefined): string | undefined {
  if (!artwork) return undefined;
  return artwork.backdropOriginal || artwork.backdropW1280 || artwork.posterOriginal;
}
