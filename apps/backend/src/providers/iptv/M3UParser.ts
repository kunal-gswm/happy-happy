import type { ParsedM3UChannel, ParsedM3UResult } from './IptvTypes.js';

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]*))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(raw)) !== null) {
    const key = match[1]!.toLowerCase();
    const val = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (val) attrs[key] = val;
  }
  return attrs;
}

function isAllowedStreamUrl(rawUrl: string, baseUrl?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  try {
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function parseM3U(content: string, baseUrl?: string): ParsedM3UResult {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let epgUrl: string | undefined;
  const channels: ParsedM3UChannel[] = [];
  const seenUrls = new Set<string>();
  let skippedCount = 0;
  let duplicateCount = 0;

  let pendingMeta: {
    attrs: Record<string, string>;
    name: string;
    groupOverride?: string;
  } | null = null;
  let pendingGroup: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      const headerAttrs = parseAttributes(line.slice('#EXTM3U'.length));
      const candidateEpgRaw = headerAttrs['url-tvg'] || headerAttrs['x-tvg-url'];
      if (candidateEpgRaw) {
        for (const part of candidateEpgRaw.split(',')) {
          const validEpg = isAllowedStreamUrl(part.trim(), baseUrl);
          if (validEpg) {
            epgUrl = validEpg;
            break;
          }
        }
      }
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      const grp = line.slice('#EXTGRP:'.length).trim();
      if (grp) {
        if (pendingMeta) pendingMeta.groupOverride = grp;
        else pendingGroup = grp;
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      // Split attributes from channel display name after the last comma outside quotes
      let inQuotes = false;
      let quoteChar = '';
      let commaIdx = -1;
      for (let c = 0; c < rest.length; c++) {
        const ch = rest[c]!;
        if ((ch === '"' || ch === "'") && (!inQuotes || quoteChar === ch)) {
          inQuotes = !inQuotes;
          quoteChar = inQuotes ? ch : '';
        } else if (ch === ',' && !inQuotes) {
          commaIdx = c;
        }
      }
      const attrPart = commaIdx >= 0 ? rest.slice(0, commaIdx) : rest;
      const displayName = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() : '';
      const attrs = parseAttributes(attrPart);
      pendingMeta = {
        attrs,
        name: displayName || attrs['tvg-name'] || attrs['tvg-id'] || '',
        groupOverride: pendingGroup,
      };
      pendingGroup = undefined;
      continue;
    }

    if (line.startsWith('#')) {
      // Ignore other #EXTVLCOPT / #KODIPROP / comments safely
      continue;
    }

    // Stream URL line
    const validUrl = isAllowedStreamUrl(line, baseUrl);
    if (!validUrl) {
      skippedCount += 1;
      pendingMeta = null;
      continue;
    }

    if (seenUrls.has(validUrl)) {
      duplicateCount += 1;
      pendingMeta = null;
      continue;
    }
    seenUrls.add(validUrl);

    const attrs = pendingMeta?.attrs ?? {};
    const name = (pendingMeta?.name || pathFallbackName(validUrl)).trim();
    const groupTitle = (
      attrs['group-title'] ||
      pendingMeta?.groupOverride ||
      'Uncategorized'
    ).trim() || 'Uncategorized';

    const catchupDaysRaw = attrs['catchup-days'] ? Number(attrs['catchup-days']) : undefined;

    channels.push({
      tvgId: attrs['tvg-id'] || undefined,
      tvgName: attrs['tvg-name'] || undefined,
      name,
      logoUrl: attrs['tvg-logo'] ? isAllowedStreamUrl(attrs['tvg-logo'], baseUrl) ?? undefined : undefined,
      groupTitle,
      language: attrs['tvg-language'] || undefined,
      country: attrs['tvg-country'] || undefined,
      streamUrl: validUrl,
      catchupMode: attrs['catchup'] || undefined,
      catchupSource: attrs['catchup-source'] || undefined,
      catchupDays: Number.isFinite(catchupDaysRaw) ? catchupDaysRaw : undefined,
      sortOrder: channels.length,
    });

    pendingMeta = null;
  }

  return { epgUrl, channels, skippedCount, duplicateCount };
}

function pathFallbackName(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const seg = u.pathname.split('/').filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : u.hostname;
  } catch {
    return 'Channel';
  }
}
