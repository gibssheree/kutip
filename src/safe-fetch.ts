// A fetch that's safe to run on a server with addresses people type in (a
// public checker): it only talks to public internet addresses, on ports 80
// and 443, so nobody can point it at the server itself, its private network,
// or a cloud metadata service. The address is checked when the connection is
// made (after DNS), and again on every redirect, so a name that resolves to a
// private address, or a redirect to one, is refused too. Responses are
// capped in size and time.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

export interface SafeFetchOptions {
  /** Most bytes to read from one response; the rest is dropped. Defaults to 5 MB. */
  maxBytes?: number;
  /** Most redirects to follow. Defaults to 5. */
  maxRedirects?: number;
  /** Milliseconds per request. Defaults to 15000. */
  timeout?: number;
  /** Ports it may connect to. Defaults to 80 and 443. */
  ports?: number[];
  /** Which IP addresses it may connect to. Defaults to `isPublicAddress` (change it only in tests). */
  allow?: (address: string) => boolean;
}

/** An error for an address the safe fetch won't connect to. */
export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedAddressError';
  }
}

const v4 = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function publicV4(ip: string): boolean {
  const n = v4(ip);
  return !V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4(base) / 2 ** (32 - bits)));
}

/** The 8 groups of an IPv6 address, as numbers (with an IPv4 tail turned into two groups). */
function v6Groups(ip: string): number[] | undefined {
  let address = ip.toLowerCase().replace(/%.*$/, '');
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1];
  if (tail) {
    const n = v4(tail);
    address = address.slice(0, -tail.length) + `${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const [head, rest] = address.split('::') as [string, string | undefined];
  const a = head ? head.split(':') : [];
  const b = rest !== undefined && rest !== '' ? rest.split(':') : [];
  const fill = rest === undefined ? [] : Array(8 - a.length - b.length).fill('0');
  const groups = [...a, ...fill, ...b].map((g) => parseInt(g || '0', 16));
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : undefined;
}

function publicV6(ip: string): boolean {
  const g = v6Groups(ip);
  if (!g) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const embeddedV4 = () => `${g6 >> 8}.${g6 & 255}.${g7 >> 8}.${g7 & 255}`;
  if (g.every((x) => x === 0)) return false; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return false; // ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return publicV4(embeddedV4()); // ::ffff:a.b.c.d, ::a.b.c.d
  if (g0 === 0x64 && g1 === 0xff9b) return publicV4(embeddedV4()); // NAT64
  if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7, unique local
  if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10, link local
  if ((g0 & 0xff00) === 0xff00) return false; // ff00::/8, multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if (g0 === 0x2001 && g1 === 0) return false; // Teredo
  if (g0 === 0x2002) return publicV4(`${g1 >> 8}.${g1 & 255}.${g2 >> 8}.${g2 & 255}`); // 6to4
  return (g0 & 0xe000) === 0x2000; // only global unicast, 2000::/3
}

/** Whether an IP address is on the public internet (not private, loopback, link-local, multicast or reserved). */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip.replace(/^\[|\]$/g, ''));
  if (kind === 4) return publicV4(ip);
  if (kind === 6) return publicV6(ip.replace(/^\[|\]$/g, ''));
  return false;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A DNS lookup that only answers with allowed (public) addresses. */
const publicLookup = (allow: (address: string) => boolean) => (hostname: string, options: { all?: boolean } | number, callback: LookupCallback) => {
  dnsLookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    const list = addresses as LookupAddress[];
    const blocked = list.find((a) => !allow(a.address));
    if (blocked || list.length === 0) return callback(new BlockedAddressError(`${hostname} points to an address that isn't public (${blocked?.address ?? 'none'})`), '');
    if (typeof options === 'object' && options.all) return callback(null, list);
    const first = list[0] as LookupAddress;
    callback(null, first.address, first.family);
  });
};

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function requestOnce(url: URL, headers: Record<string, string>, options: Required<SafeFetchOptions>, signal?: AbortSignal | null): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const timer = AbortSignal.timeout(options.timeout);
    const signals = signal ? AbortSignal.any([signal, timer]) : timer;
    const req = client.request(
      url,
      { method: 'GET', headers: { 'accept-encoding': 'gzip, deflate, br', ...headers }, lookup: publicLookup(options.allow) as never, signal: signals, agent: false },
      (res) => {
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        const stream =
          encoding === 'gzip' || encoding === 'x-gzip' ? res.pipe(zlib.createGunzip())
            : encoding === 'br' ? res.pipe(zlib.createBrotliDecompress())
              : encoding === 'deflate' ? res.pipe(zlib.createInflate())
                : res;
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        stream.on('data', (chunk: Buffer) => {
          if (size >= options.maxBytes) return;
          const room = options.maxBytes - size;
          chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
          size += Math.min(chunk.length, room);
          if (size >= options.maxBytes) {
            // (enough: keep what we have and stop reading)
            res.destroy();
            finish();
          }
        });
        stream.on('end', finish);
        stream.on('error', (error) => (size > 0 ? finish() : reject(error)));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/**
 * A fetch (GET only) for addresses you don't control. Use it with check():
 * `check(url, { fetch: createSafeFetch() })`.
 */
export function createSafeFetch(options: SafeFetchOptions = {}): typeof fetch {
  const settings: Required<SafeFetchOptions> = {
    maxBytes: options.maxBytes ?? 5 * 1024 * 1024,
    maxRedirects: options.maxRedirects ?? 5,
    timeout: options.timeout ?? 15000,
    ports: options.ports ?? [80, 443],
    allow: options.allow ?? isPublicAddress,
  };
  return (async (input: string | URL | Request, init?: RequestInit) => {
    let url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    for (let hop = 0; ; hop++) {
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError(`Only http and https addresses can be fetched (${url.protocol})`);
      const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
      if (!settings.ports.includes(port)) throw new BlockedAddressError(`Port ${port} isn't allowed`);
      if (url.username || url.password) throw new BlockedAddressError('Addresses with a user name or password aren\'t allowed');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) && !settings.allow(host)) throw new BlockedAddressError(`${host} isn't a public address`);
      const raw = await requestOnce(url, headers, settings, init?.signal);
      const location = raw.headers.location;
      if (raw.status >= 300 && raw.status < 400 && location && init?.redirect !== 'manual') {
        if (hop >= settings.maxRedirects) throw new Error(`Too many redirects (more than ${settings.maxRedirects})`);
        url = new URL(Array.isArray(location) ? (location[0] ?? '') : location, url);
        continue;
      }
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(raw.headers)) {
        if (value === undefined || key === 'content-encoding' || key === 'content-length' || key === 'set-cookie') continue;
        responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
      }
      const status = raw.status >= 200 && raw.status <= 599 ? raw.status : 502;
      const empty = status === 204 || status === 205 || status === 304;
      const response = new Response(empty ? null : new Uint8Array(raw.body), { status, headers: responseHeaders });
      Object.defineProperty(response, 'url', { value: url.href });
      return response;
    }
  }) as typeof fetch;
}
