import net from 'node:net';
import dns from 'node:dns/promises';

const PRIVATE_IPV4_CIDRS = [
  { prefix: '10.', mask: 8 },
  { prefix: '127.', mask: 8 },
  { prefix: '169.254.', mask: 16 },
  { prefix: '0.', mask: 8 },
];

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    );
  }

  if (!net.isIPv4(ip)) return true;

  for (const cidr of PRIVATE_IPV4_CIDRS) {
    if (ip.startsWith(cidr.prefix)) return true;
  }

  const parts = ip.split('.').map(Number);
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;

  return false;
}

/**
 * Validates that a remote URL is HTTP/HTTPS and does not resolve to localhost or private networks.
 */
export async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Access to localhost or internal hostnames is blocked');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('Access to private IP addresses is blocked');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        throw new Error(`DNS resolved to private IP (${rec.address}); blocked by SSRF protection`);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('SSRF')) {
      throw err;
    }
    // Allow DNS failure to be handled by fetch timeout/error
  }

  return parsed;
}
