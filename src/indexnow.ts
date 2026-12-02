// IndexNow (indexnow.org): tells search engines which pages changed, so they
// come and read them now instead of on their next crawl. One ping reaches
// Bing (whose index Copilot and ChatGPT search draw on), Yandex, Naver,
// Seznam and the others that share it. A site proves it's yours by serving
// a key file, /<key>.txt with the key in it: `kutip build` writes it, and
// `kutip indexnow` sends the pages in your live sitemap once the site is up.
import { parseRobots } from './robots.ts';
import { readSitemap } from './sitemap.ts';
import { siteRoot } from './util.ts';

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

/** An IndexNow key: 8 to 128 letters, digits and dashes. */
export const isIndexNowKey = (key: string) => /^[a-zA-Z0-9-]{8,128}$/.test(key);

/**
 * The key kutip uses unless you give your own: made from the site's address,
 * so the build and the ping agree without anything stored between them.
 */
export async function indexNowKey(siteUrl: string): Promise<string> {
  const bytes = new TextEncoder().encode(`kutip-indexnow:${siteRoot({ url: siteUrl })}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Where the key file is served: <key>.txt at the site's root. */
export const keyFileUrl = (siteUrl: string, key: string) => new URL(`${key}.txt`, siteRoot({ url: siteUrl })).href;

export interface IndexNowOptions {
  /** A fetch to use instead of the global one (for tests, or a proxy). */
  fetch?: typeof fetch;
  /** Where to send the ping. Defaults to api.indexnow.org, which passes it on to every IndexNow engine. */
  endpoint?: string;
  /** Milliseconds to wait for each request. Defaults to 15000. */
  timeout?: number;
  /** The User-Agent header. */
  userAgent?: string;
}

export interface IndexNowResult {
  /** True when every request was taken. */
  ok: boolean;
  /** The URLs sent and taken. */
  sent: string[];
  /** URLs left out because they aren't on the site's host. */
  skipped: string[];
  /** The last HTTP status. */
  status: number;
  /** What the status means. */
  message: string;
}

const MEANING: Record<number, string> = {
  200: 'received',
  202: 'accepted (the key file is checked next)',
  400: 'the request was malformed',
  403: "the key wasn't found in the key file, or doesn't match",
  422: "a URL isn't on the site's host, or the key doesn't match",
  429: 'too many requests: try again later',
};

/** Sends a site's changed URLs to IndexNow, 10,000 at a time. Only URLs on the site's own host are sent. */
export async function submitIndexNow(siteUrl: string, key: string, urls: string[], options: IndexNowOptions = {}): Promise<IndexNowResult> {
  if (!isIndexNowKey(key)) throw new Error(`"${key}" isn't an IndexNow key: use 8 to 128 letters, digits or dashes.`);
  const doFetch = options.fetch ?? globalThis.fetch;
  const host = new URL(siteRoot({ url: siteUrl })).host;
  const onHost = (url: string) => {
    try {
      return new URL(url).host === host;
    } catch {
      return false;
    }
  };
  const unique = [...new Set(urls)];
  const own = unique.filter(onHost);
  const skipped = unique.filter((u) => !onHost(u));
  const sent: string[] = [];
  let status = 0;
  for (let i = 0; i < own.length; i += 10_000) {
    const batch = own.slice(i, i + 10_000);
    const response = await doFetch(options.endpoint ?? INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', ...(options.userAgent ? { 'user-agent': options.userAgent } : {}) },
      body: JSON.stringify({ host, key, keyLocation: keyFileUrl(siteUrl, key), urlList: batch }),
      signal: AbortSignal.timeout(options.timeout ?? 15000),
    });
    status = response.status;
    if (!response.ok) {
      const said = MEANING[status] ?? (await response.text().catch(() => '')).trim().slice(0, 200);
      return { ok: false, sent, skipped, status, message: `HTTP ${status}${said ? `: ${said}` : ''}` };
    }
    sent.push(...batch);
  }
  return { ok: true, sent, skipped, status, message: status ? `HTTP ${status}: ${MEANING[status] ?? 'taken'}` : 'nothing to send' };
}

/**
 * The pages in a live site's sitemap, with their lastmod: the sitemaps
 * robots.txt names, else /sitemap.xml or /sitemap-index.xml, and the
 * sitemaps a sitemap index lists (up to 50).
 */
export async function liveSitemap(siteUrl: string, options: Pick<IndexNowOptions, 'fetch' | 'timeout' | 'userAgent'> = {}): Promise<{ url: string; lastmod?: string }[]> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const root = siteRoot({ url: siteUrl });
  const get = async (url: string): Promise<string | undefined> => {
    try {
      const response = await doFetch(url, { headers: options.userAgent ? { 'user-agent': options.userAgent } : {}, signal: AbortSignal.timeout(options.timeout ?? 15000) });
      if (!response.ok) return undefined;
      if (/\.gz$/i.test(new URL(response.url || url).pathname) && response.body && !/xml|text/i.test(response.headers.get('content-type') ?? '')) {
        return await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
      }
      return await response.text();
    } catch {
      return undefined;
    }
  };
  const robots = await get(new URL('robots.txt', root).href);
  const listed = robots ? parseRobots(robots).sitemaps : [];
  const candidates = listed.length ? listed : ['sitemap.xml', 'sitemap-index.xml', 'sitemap_index.xml'].map((p) => new URL(p, root).href);
  const pages = new Map<string, string | undefined>();
  const seen = new Set<string>();
  const queue = [...candidates];
  // (without robots.txt naming one, the first of the usual addresses that has a sitemap is the site's)
  let guessing = !listed.length;
  while (queue.length && seen.size < 50) {
    const url = queue.shift() as string;
    if (seen.has(url)) continue;
    seen.add(url);
    const xml = await get(url);
    if (!xml || !/<(urlset|sitemapindex)\b/i.test(xml)) continue;
    const entries = readSitemap(xml);
    for (const page of entries.pages) if (!pages.has(page.url)) pages.set(page.url, page.lastmod);
    if (guessing) {
      queue.length = 0;
      guessing = false;
    }
    queue.push(...entries.sitemaps);
  }
  return [...pages].map(([url, lastmod]) => (lastmod ? { url, lastmod } : { url }));
}
