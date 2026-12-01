// For a built site on disk (any static site generator): reads every HTML page
// in a folder, writes llms.txt, llms-full.txt, sitemap.xml and, if the site
// has none, robots.txt next to them, and adds JSON-LD to every page that has
// none. The Astro integration and `kutip build` use this.
import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { cleanTitle, pageFromHtml } from './index.ts';
import { jsonLd, pageGraph } from './schema.ts';
import { llmsFullTxt, llmsTxt } from './llms.ts';
import { robotsTxt, type RobotsOptions } from './robots.ts';
import { sitemapXml } from './sitemap.ts';
import type { Image, Page, SiteConfig } from './types.ts';
import { absolute, siteRoot } from './util.ts';

export { createSafeFetch, isPublicAddress, BlockedAddressError, type SafeFetchOptions } from './safe-fetch.ts';

export interface BuildOptions extends Omit<SiteConfig, 'pages'> {
  /** Pages to add, or to change by URL (`{ url: '/', type: 'ProfilePage' }`, `{ url: '/old', noindex: true }`). */
  pages?: (Partial<Page> & { url: string })[];
  /** Paths to leave out, with * for one folder level and ** for any (`/drafts/**`, `/tags/*`). */
  exclude?: string[];
  /** Paths to list under "Optional" in llms.txt (still in llms-full.txt and the sitemap). */
  optional?: string[];
  /** Section titles by path, for llms.txt (`{ '/blog/': 'Blog' }`). Pages are grouped by their first folder unless given. */
  groups?: Record<string, string>;
  /** `always` or `never` puts or takes off the slash at the end of page URLs. Defaults to keeping them as the files have them (`/about/` for about/index.html). */
  trailingSlash?: 'always' | 'never' | 'ignore';
  /** Write llms.txt. Defaults to true. */
  llms?: boolean;
  /** Write llms-full.txt. Defaults to true. */
  llmsFull?: boolean;
  /** Write sitemap.xml. Defaults to true. */
  sitemap?: boolean;
  /** Write a robots.txt when the site has none (never over your own). Defaults to true. */
  robots?: boolean | RobotsOptions;
  /** `build` dates pages that don't say when they changed with today's date in the sitemap. Defaults to leaving them undated. */
  lastmod?: 'build' | false;
  /** Add each page's JSON-LD (the site, its owner and the page, joined by @id) to built pages that have none. Defaults to true. */
  jsonLd?: boolean;
  /** Files something else serves (a route of your own): never written. */
  keep?: string[];
}

export interface BuildResult {
  /** The pages it found, in the order they're listed. */
  pages: Page[];
  /** The files it wrote. */
  written: string[];
  /** The files it left alone, because the site already has them. */
  kept: string[];
  /** How many built pages it added JSON-LD to. */
  jsonLd: number;
}

async function htmlFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await htmlFiles(path)));
    else if (entry.isFile() && entry.name.endsWith('.html')) out.push(path);
  }
  return out;
}

const exists = (path: string) => access(path).then(() => true, () => false);

/** `/drafts/**` matches /drafts/a/b; `/tags/*` matches /tags/x but not /tags/x/y. A trailing slash doesn't matter. */
export function pathMatches(pattern: string, path: string): boolean {
  const trim = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p) || '/';
  const regex = trim(pattern)
    .split(/(\*\*|\*)/)
    .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${regex}$`).test(trim(path));
}

/** The path a built file is served at: about/index.html → about/, about.html → about, index.html → (the root). */
export function pathOf(file: string, trailingSlash: BuildOptions['trailingSlash'] = 'ignore'): string {
  let path = file.split(sep).join('/');
  if (path === 'index.html') path = '';
  else if (path.endsWith('/index.html')) path = path.slice(0, -'index.html'.length);
  else path = path.slice(0, -'.html'.length);
  if (path === '') return '';
  if (trailingSlash === 'always' && !path.endsWith('/')) return `${path}/`;
  if (trailingSlash === 'never') return path.replace(/\/$/, '');
  return path;
}

const titleCase = (s: string) => {
  const t = decodeURIComponent(s).replace(/[-_]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

interface Entry {
  file: string;
  html: string;
  page: Page;
}

async function readEntries(dir: string, options: BuildOptions): Promise<Entry[]> {
  const config = { url: options.url };
  const root = siteRoot(config);
  const entries: Entry[] = [];
  for (const file of (await htmlFiles(dir)).sort()) {
    const rel = relative(dir, file);
    if (/^(404|500)(\/index)?\.html$/.test(rel.split(sep).join('/'))) continue;
    const html = await readFile(file, 'utf8');
    if (!/<html[\s>]/i.test(html)) continue; // (a fragment or a verification file)
    if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(html)) continue; // (a redirect)
    const path = pathOf(rel, options.trailingSlash);
    if (options.exclude?.some((p) => pathMatches(p, `/${path}`))) continue;
    entries.push({ file, html, page: pageFromHtml(html, absolute(config, path || root), { siteName: options.name, siteUrl: root }) });
  }
  return entries;
}

/** Reads every page in a built site's folder. Error pages and redirects are skipped; noindex pages come back flagged. */
export async function readPages(dir: string, options: BuildOptions): Promise<Page[]> {
  return (await readEntries(dir, options)).map((e) => e.page);
}

/** The page's HTML with its JSON-LD added before </head> (or before <body> where </head> is left out), or undefined if it has some already. */
export function withJsonLd(html: string, graph: unknown): string | undefined {
  if (/<script\b[^>]*type\s*=\s*["']?application\/ld\+json/i.test(html)) return undefined;
  const tag = `<script type="application/ld+json">${jsonLd(graph)}</script>`;
  const head = html.search(/<\/head\s*>/i);
  if (head >= 0) return html.slice(0, head) + tag + html.slice(head);
  const body = html.search(/<body[\s>]/i);
  if (body >= 0) return html.slice(0, body) + tag + html.slice(body);
  return undefined;
}

const key = (url: string) => url.replace(/\/+$/, '');

/** Ends that three or more titles share (" · Blog", " | Docs"), to take off: the section heading says it already. */
function sharedSuffixes(titles: string[]): string[] {
  const counts = new Map<string, number>();
  for (const title of titles) {
    const end = /\s[|·•–—-]\s+([^|·•–—]+)$/.exec(title)?.[1]?.trim();
    if (end) counts.set(end, (counts.get(end) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= 3).map(([end]) => end);
}

/** Applies the options to the pages found: changes by URL, extra pages, sections and optional ones. */
export function arrange(found: Page[], options: BuildOptions): Page[] {
  const config = { url: options.url };
  const root = siteRoot(config);
  const suffixes = sharedSuffixes(found.map((p) => p.title));
  for (const page of found) for (const suffix of suffixes) page.title = cleanTitle(page.title, suffix);
  const byUrl = new Map(found.map((p) => [key(p.url), p]));
  for (const change of options.pages ?? []) {
    const url = absolute(config, change.url);
    const page = byUrl.get(key(url));
    if (page) Object.assign(page, { ...change, url: page.url });
    else if (change.title) byUrl.set(key(url), { ...change, title: change.title, url });
  }
  // (a page on this site by its path from the site's root, /blog/x; one elsewhere by its full URL)
  const pathOfUrl = (url: string) => (url.startsWith(root) ? `/${url.slice(root.length)}` : url);
  const pages = [...byUrl.values()].sort((a, b) => {
    const pa = pathOfUrl(a.url);
    const pb = pathOfUrl(b.url);
    const rank = (p: string) => (p === '/' ? 0 : p.startsWith('/') ? 1 : 2); // the home page, this site, elsewhere
    return rank(pa) - rank(pb) || pa.localeCompare(pb, 'en', { numeric: true });
  });
  // a picture on three or more pages and most of them (the logo, the share image) is the site's,
  // not each page's: it's listed once, on the first page
  const imageUrl = (image: string | Image) => (typeof image === 'string' ? image : image.url);
  const counts = new Map<string, number>();
  for (const page of pages) for (const url of new Set((page.images ?? []).map(imageUrl))) counts.set(url, (counts.get(url) ?? 0) + 1);
  const shared = new Set([...counts].filter(([, n]) => n >= 3 && n > pages.length / 2).map(([url]) => url));
  if (shared.size) {
    pages.forEach((page, i) => {
      if (i === 0 || !page.images) return;
      page.images = page.images.filter((image) => !shared.has(imageUrl(image)));
      if (page.images.length === 0) delete page.images;
    });
  }
  // sections: the ones asked for, else by first folder (a folder with pages under it)
  const folders = new Set(pages.map((p) => pathOfUrl(p.url).split('/').filter(Boolean)).filter((parts) => parts.length > 1).map((parts) => parts[0]));
  const groups = Object.entries(options.groups ?? {}).sort(([a], [b]) => b.length - a.length);
  for (const page of pages) {
    const path = pathOfUrl(page.url);
    if (options.optional?.some((p) => pathMatches(p, path))) page.optional = true;
    if (page.section) continue;
    const group = groups.find(([prefix]) => path === prefix.replace(/\/$/, '') || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
    if (group) page.section = group[1];
    else {
      const first = path.split('/').filter(Boolean)[0];
      if (first && folders.has(first)) page.section = titleCase(first);
    }
  }
  return pages;
}

/**
 * Reads a built site in `dir`, writes its llms.txt, llms-full.txt, sitemap.xml
 * and (if missing) robots.txt there, and adds JSON-LD to pages that have none.
 */
export async function buildDir(dir: string, options: BuildOptions): Promise<BuildResult> {
  const entries = await readEntries(dir, options);
  const pages = arrange(entries.map((e) => e.page), options);
  const config: SiteConfig = { ...options, pages: pages.map((p) => ({ ...p, title: cleanTitle(p.title, options.name) })) };
  const today = new Date().toISOString().slice(0, 10);
  const files: [string, boolean, () => string][] = [
    ['llms.txt', options.llms !== false, () => llmsTxt(config)],
    ['llms-full.txt', options.llmsFull !== false, () => llmsFullTxt(config)],
    ['sitemap.xml', options.sitemap !== false, () => sitemapXml(config, options.lastmod === 'build' ? { lastmod: today } : {})],
    ['robots.txt', options.robots !== false, () => robotsTxt(config, { sitemap: options.sitemap !== false, ...(typeof options.robots === 'object' ? options.robots : {}) })],
  ];
  const written: string[] = [];
  const kept: string[] = [];
  for (const [name, wanted, make] of files) {
    if (!wanted) continue;
    const path = join(dir, name);
    if (options.keep?.includes(name) || (await exists(path))) {
      kept.push(name);
      continue;
    }
    await writeFile(path, make());
    written.push(name);
  }
  // each page's JSON-LD, where it has none (a page with the <Kutip /> component, or its own, is left alone)
  let added = 0;
  if (options.jsonLd !== false) {
    for (const { file, html, page } of entries) {
      if (page.noindex) continue;
      const out = withJsonLd(html, pageGraph(config, { ...page, title: cleanTitle(page.title, options.name) }));
      if (!out) continue;
      await writeFile(file, out);
      added++;
    }
  }
  return { pages: config.pages ?? [], written, kept, jsonLd: added };
}
