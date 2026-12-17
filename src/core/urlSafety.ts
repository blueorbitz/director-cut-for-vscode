import { isIP } from 'node:net';

export type UrlKind = 'local' | 'own' | 'private' | 'public' | 'unsupported' | 'invalid';

export interface UrlClass {
  kind: UrlKind;
  host: string;
  /** True when the user must allow this URL before the crew opens it. */
  needsConfirmation: boolean;
}

/** Lower-case host without brackets or trailing dot. Empty when the URL has no usable host. */
export function hostOf(url: string): string {
  const raw = (url || '').trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const h = new URL(withScheme).hostname;
    return h.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  } catch {
    return '';
  }
}

function ipv4Parts(ip: string): number[] | undefined {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : undefined;
}

function unmapV6(host: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
  if (m?.[1]) return m[1];
  // WHATWG URL prints mapped addresses as ::ffff:7f00:1
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (hex?.[1] && hex[2]) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return host;
}

function isLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const h = unmapV6(host);
  if (isIP(h) === 6) return h === '::1' || h === '0:0:0:0:0:0:0:1';
  const p = ipv4Parts(h);
  return !!p && p[0] === 127;
}

function isPrivateHost(host: string): boolean {
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan') || host.endsWith('.home.arpa')) return true;
  const h = unmapV6(host);
  if (isIP(h) === 6) return /^(fc|fd|fe[89ab])/i.test(h);
  const p = ipv4Parts(h);
  if (!p) return false;
  const [a, b] = p as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0 || (a === 100 && b >= 64 && b <= 127);
}

interface Origin {
  scheme?: string;
  host: string;
  port?: string;
}

function parseOrigin(url: string): Origin | undefined {
  const raw = (url || '').trim();
  const explicit = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  try {
    const u = new URL(explicit ? raw : `http://${raw}`);
    const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (!host) return undefined;
    return { ...(explicit ? { scheme: explicit } : {}), host, ...(u.port ? { port: u.port } : {}) };
  } catch {
    return undefined;
  }
}

const defaultPort = (scheme: string): string => (scheme === 'https' ? '443' : '80');

/** An own-host entry matches on host AND port (and scheme when it names one). `app.test` does not authorise `app.test:6379`. */
function isOwn(candidate: string, host: string, ownHosts: Iterable<string>): boolean {
  const c = parseOrigin(candidate);
  if (!c) return false;
  const cScheme = c.scheme ?? 'http';
  const cPort = c.port ?? defaultPort(cScheme);
  for (const entry of ownHosts) {
    const o = parseOrigin(entry);
    if (!o || o.host !== host) continue;
    if (o.scheme && o.scheme !== cScheme) continue;
    if ((o.port ?? defaultPort(o.scheme ?? cScheme)) !== cPort) continue;
    return true;
  }
  return false;
}

/**
 * Classifies a URL. Loopback and the user's own hosts need no confirmation.
 * Everything else (private networks included) does.
 * Lookalikes such as localhost.evil.com or 127.0.0.1.evil.com are public.
 */
export function classifyUrl(url: string, ownHosts: Iterable<string> = []): UrlClass {
  const raw = (url || '').trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1]?.toLowerCase();
  if (scheme && scheme !== 'http' && scheme !== 'https' && /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    return { kind: 'unsupported', host: '', needsConfirmation: true };
  }
  if (/^(javascript|data|file|vbscript|blob):/i.test(raw)) return { kind: 'unsupported', host: '', needsConfirmation: true };
  const host = hostOf(raw);
  if (!host) return { kind: 'invalid', host: '', needsConfirmation: true };
  if (isLoopbackHost(host)) return { kind: 'local', host, needsConfirmation: false };
  if (isOwn(raw, host, ownHosts)) return { kind: 'own', host, needsConfirmation: false };
  if (isPrivateHost(host)) return { kind: 'private', host, needsConfirmation: true };
  return { kind: 'public', host, needsConfirmation: true };
}

export function requiresConfirmation(url: string, ownHosts: Iterable<string> = []): boolean {
  return classifyUrl(url, ownHosts).needsConfirmation;
}
