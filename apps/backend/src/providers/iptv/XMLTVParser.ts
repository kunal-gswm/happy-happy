import type { ParsedXmltvChannel, ParsedXmltvProgram, ParsedXmltvResult } from './IptvTypes.js';

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .trim();
}

function parseTagAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]!] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function extractFirstTagText(body: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = re.exec(body);
  if (!m) return undefined;
  const text = decodeXmlEntities(m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  return text || undefined;
}

/**
 * Parses XMLTV date strings such as:
 * - "20261129140000 +0000"
 * - "20261129140000 +0530"
 * - "20261129140000Z"
 * - "202611291400"
 */
export function parseXmltvTimestamp(raw: string): Date | null {
  const trimmed = raw.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-]\d{2}:?\d{2}|Z))?$/i.exec(trimmed);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const tz = m[7];

  let utcMs = Date.UTC(year, month, day, hour, minute, second);
  if (tz && tz.toUpperCase() !== 'Z') {
    const cleanTz = tz.replace(':', '');
    const sign = cleanTz.startsWith('-') ? -1 : 1;
    const tzH = Number(cleanTz.slice(1, 3));
    const tzM = Number(cleanTz.slice(3, 5));
    const offsetMs = sign * (tzH * 60 + tzM) * 60 * 1000;
    utcMs -= offsetMs;
  }

  const d = new Date(utcMs);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseXMLTV(xml: string): ParsedXmltvResult {
  const clean = xml.replace(/^\uFEFF/, '');
  if (!/<tv[\s>]/i.test(clean)) {
    throw new Error('Malformed XMLTV: missing <tv> root element');
  }

  const channels: ParsedXmltvChannel[] = [];
  const channelNameMap = new Map<string, string>();
  const channelRe = /<channel\s+([^>]+)>([\s\S]*?)<\/channel>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = channelRe.exec(clean)) !== null) {
    const attrs = parseTagAttributes(cm[1]!);
    const id = attrs.id?.trim();
    if (!id) continue;
    const displayName = extractFirstTagText(cm[2]!, 'display-name');
    const iconMatch = /<icon\s+([^>]*?)\/?\s*>/i.exec(cm[2]!);
    const iconUrl = iconMatch ? parseTagAttributes(iconMatch[1]!).src : undefined;
    if (displayName) channelNameMap.set(id, displayName);
    channels.push({ id, displayName, iconUrl });
  }

  const programs: ParsedXmltvProgram[] = [];
  const progRe = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = progRe.exec(clean)) !== null) {
    const attrs = parseTagAttributes(pm[1]!);
    const channelId = attrs.channel?.trim();
    const startTime = attrs.start ? parseXmltvTimestamp(attrs.start) : null;
    const stopTime = attrs.stop ? parseXmltvTimestamp(attrs.stop) : null;
    if (!channelId || !startTime || !stopTime || stopTime <= startTime) continue;

    const title = extractFirstTagText(pm[2]!, 'title');
    if (!title) continue;

    programs.push({
      channelId,
      channelName: channelNameMap.get(channelId),
      title,
      description: extractFirstTagText(pm[2]!, 'desc'),
      category: extractFirstTagText(pm[2]!, 'category'),
      startTime,
      endTime: stopTime,
    });
  }

  return { channels, programs };
}
