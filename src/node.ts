// For a built site on disk (any static site generator): reads every HTML page
// in a folder and writes, next to them, llms.txt, llms-full.txt, sitemap.xml,
// a feed of the dated pages, an IndexNow key and, if the site has none,
// robots.txt. Beside each page it writes a Markdown copy, and into each page
// its JSON-LD (where it has none) and links to the Markdown, llms.txt and the
// feed. The Astro integration and `kutip build` use this.
//
// Each file it writes ends with a stamp, a last line with a hash of the rest,
// so a later build can tell its own files (to write again) from yours (to
// leave alone): a build folder that isn't emptied first (Hugo's public/,
// Eleventy's _site/) still has last build's. A file of its own that you
// edit no longer matches its hash, and becomes yours.
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { atomFeed, feedPages } from './feed.ts';
import { readHtml, type HtmlInfo } from './html.ts';
import { cleanTitle, pageFromInfo } from './index.ts';
import { indexNowKey, isIndexNowKey } from './indexnow.ts';
import { jsonLd, pageGraph } from './schema.ts';
import { llmsFullTxt, llmsTxt } from './llms.ts';
import { isPageMarkdown, markdownUrl, pageMarkdown } from './markdown.ts';
import { robotsTxt, type RobotsOptions } from './robots.ts';
import { sitemapXml } from './sitemap.ts';
import type { Image, Page, SiteConfig } from './types.ts';
import { absolute, escapeXml, oneLine, siteRoot } from './util.ts';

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
  /** Write a robots.txt when the site has none (never over your own). Defaults to true. `{ signals: { aiTrain: false } }` changes its Content-Signal line. */
  robots?: boolean | RobotsOptions;
  /** Write a Markdown copy of each page next to it (/about/ → /about/index.html.md) and link it from the page. Defaults to true. */
  markdown?: boolean;
  /** Write feed.xml, an Atom feed of the pages that have a publish date, when the site has no feed of its own. Defaults to true. */
  feed?: boolean;
  /** Write an IndexNow key file, so `kutip indexnow` can tell Bing and others which pages changed. `true` (the default) uses a key made from the site's address; a string is your own key. */
  indexnow?: boolean | string;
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
  /** How many Markdown copies of pages it wrote. */
  markdown: number;
  /** What would help engines know who is behind the site, from the options: a missing owner, description or profiles. */
  hints: string[];
  /** The IndexNow key, when it wrote the key file (`<key>.txt`). */
  indexnowKey?: string;
}

/** A file's name for people: the IndexNow key file says what it is. */
export function fileLabel(result: Pick<BuildResult, 'indexnowKey'>, name: string): string {
  return result.indexnowKey && name === `${result.indexnowKey}.txt` ? `IndexNow key (${name})` : name;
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
const readIfThere = (path: string) => readFile(path, 'utf8').catch(() => undefined);

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const STAMP = /\n((?:<!-- |# )Written by kutip build \(([0-9a-f]{12})\)(?: -->)?)\n?$/;

/** A file's text with kutip's stamp as its last line: a comment (# in robots.txt, <!-- --> elsewhere) with a hash of the rest. */
export function withStamp(name: string, text: string): string {
  const body = text.endsWith('\n') ? text : `${text}\n`;
  const mark = `Written by kutip build (${digest(body)})`;
  return `${body}\n${name.endsWith('robots.txt') ? `# ${mark}` : `<!-- ${mark} -->`}\n`;
}

/** The text before kutip's stamp, if the file has one and nothing above it has changed since; else undefined (the file is yours). */
export function stampedBody(text: string): string | undefined {
  const match = STAMP.exec(text);
  if (!match) return undefined;
  const body = text.slice(0, match.index);
  return digest(body) === match[2] ? body : undefined;
}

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
  info: HtmlInfo;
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
    const url = absolute(config, path || root);
    const info = readHtml(html, url);
    entries.push({ file, html, info, page: pageFromInfo(info, url, { siteName: options.name, siteUrl: root }) });
  }
  return entries;
}

/** Reads every page in a built site's folder. Error pages and redirects are skipped; noindex pages come back flagged. */
export async function readPages(dir: string, options: BuildOptions): Promise<Page[]> {
  return (await readEntries(dir, options)).map((e) => e.page);
}

/** The page's HTML with tags added at the end of its head (before </head>, or before <body> where </head> is left out), or undefined if there's no place for them. */
export function withHead(html: string, tags: string): string | undefined {
  const head = html.search(/<\/head\s*>/i);
  if (head >= 0) return html.slice(0, head) + tags + html.slice(head);
  const body = html.search(/<body[\s>]/i);
  if (body >= 0) return html.slice(0, body) + tags + html.slice(body);
  return undefined;
}

const hasJsonLd = (html: string) => /<script\b[^>]*type\s*=\s*["']?application\/ld\+json/i.test(html);

/** The page's HTML with its JSON-LD added at the end of its head, or undefined if it has some already. */
export function withJsonLd(html: string, graph: unknown): string | undefined {
  if (hasJsonLd(html)) return undefined;
  return withHead(html, `<script type="application/ld+json">${jsonLd(graph)}</script>`);
}

const alternate = (type: string, href: string, title: string) => `<link rel="alternate" type="${type}" href="${escapeXml(href)}" title="${escapeXml(title)}">`;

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
  // a folder's own page that lists the pages in it (/blog/ and its posts) is a CollectionPage, with them as its
  // items, newest first when they have dates
  const time = (p: Page) => (p.published ? new Date(p.published).getTime() || 0 : 0);
  const listable = pages.filter((p) => !p.noindex && p.url.startsWith(root));
  for (const page of pages) {
    if (page.noindex || page.items || (page.type && page.type !== 'CollectionPage') || !page.url.startsWith(root)) continue;
    const path = pathOfUrl(page.url);
    if (path === '/') continue;
    const folder = path.endsWith('/') ? path : `${path}/`;
    const children = listable.filter((p) => {
      const rest = pathOfUrl(p.url).slice(folder.length).replace(/\/$/, '');
      return pathOfUrl(p.url).startsWith(folder) && rest !== '' && !rest.includes('/');
    });
    if (children.length < 2) continue;
    page.type = 'CollectionPage';
    page.items = children
      .sort((a, b) => time(b) - time(a))
      .slice(0, 100)
      .map((p) => ({ url: p.url, title: p.title }));
  }
  return pages;
}

/** What would help answer engines know who is behind the site, from what the options leave out. */
export function hints(options: Pick<BuildOptions, 'description' | 'owner'>): string[] {
  const out: string[] = [];
  const owner = options.owner;
  if (!options.description) out.push('Add a description: a line or two on who or what this is. It opens llms.txt and goes in the JSON-LD.');
  if (!owner) out.push('Say who is behind the site (owner: a Person or an Organization). An answer engine vouches for a source it can name.');
  else if (!owner.sameAs?.length) out.push('Add owner.sameAs: links to the owner\'s profiles elsewhere (LinkedIn, GitHub, Crunchbase…), so answer engines know it\'s the same person or company.');
  else if (!owner.sameAs.some((s) => /wikidata\.org|wikipedia\.org/i.test(s))) out.push('If the owner has a Wikidata or Wikipedia page, add it to owner.sameAs: it\'s how answer engines tell a name apart from others like it.');
  return out;
}

/** Where a file for this URL goes in the build folder, or undefined if the URL isn't in it. */
function fileFor(dir: string, root: string, url: string): string | undefined {
  if (!url.startsWith(root)) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(url.slice(root.length));
  } catch {
    return undefined;
  }
  const file = resolve(dir, path);
  return file.startsWith(resolve(dir) + sep) ? file : undefined;
}

/**
 * Reads a built site in `dir` and writes its files there: llms.txt,
 * llms-full.txt, sitemap.xml, feed.xml (with dated pages, and no feed of the
 * site's own), the IndexNow key and (if missing) robots.txt; a Markdown copy
 * of each page; and, into each page, its JSON-LD where it has none, and links
 * to its Markdown copy, llms.txt and the feed.
 */
export async function buildDir(dir: string, options: BuildOptions): Promise<BuildResult> {
  const entries = await readEntries(dir, options);
  const pages = arrange(entries.map((e) => e.page), options);
  const config: SiteConfig = { ...options, pages: pages.map((p) => ({ ...p, title: cleanTitle(p.title, options.name) })) };
  const root = siteRoot(config);
  const today = new Date().toISOString().slice(0, 10);
  const key = options.indexnow === false ? undefined : typeof options.indexnow === 'string' ? options.indexnow : await indexNowKey(options.url);
  if (key !== undefined && !isIndexNowKey(key)) throw new Error(`"${key}" isn't an IndexNow key: use 8 to 128 letters, digits or dashes.`);
  // (a site that links to a feed of its own keeps it)
  const feedUrl = absolute(config, 'feed.xml');
  const ownFeed = entries.some((e) =>
    e.info.feeds.some((href) => {
      try {
        return new URL(href, e.page.url).href !== feedUrl;
      } catch {
        return false;
      }
    }),
  );
  const writing = new Set<string>();
  const written: string[] = [];
  const kept: string[] = [];
  const served = (name: string) => writing.has(name) || kept.includes(name);
  const files: [string, boolean, () => string][] = [
    ['llms.txt', options.llms !== false, () => llmsTxt(config)],
    ['llms-full.txt', options.llmsFull !== false, () => llmsFullTxt(config)],
    ['sitemap.xml', options.sitemap !== false, () => sitemapXml(config, options.lastmod === 'build' ? { lastmod: today } : {})],
    [
      'robots.txt',
      options.robots !== false,
      () => robotsTxt(config, { sitemap: options.sitemap !== false, sitemaps: served('feed.xml') ? ['feed.xml'] : [], ...(typeof options.robots === 'object' ? options.robots : {}) }),
    ],
    ['feed.xml', options.feed !== false && !ownFeed && feedPages(config).length > 0, () => atomFeed(config)],
  ];
  // (a file there already is yours, unless it's one a kutip build wrote and nobody has changed since)
  for (const [name, wanted] of files) {
    if (!wanted) continue;
    const there = options.keep?.includes(name) ? '' : await readIfThere(join(dir, name));
    if (there === undefined || stampedBody(there) !== undefined) writing.add(name);
    else kept.push(name);
  }
  for (const [name, , make] of files) {
    if (!writing.has(name)) continue;
    await writeFile(join(dir, name), withStamp(name, make()));
    written.push(name);
  }
  // (the key file holds only the key, so a new build may always write it again)
  if (key && !options.keep?.includes(`${key}.txt`)) {
    await writeFile(join(dir, `${key}.txt`), key);
    written.push(`${key}.txt`);
  }

  const byUrl = new Map((config.pages ?? []).map((p) => [p.url, p]));
  // the config's questions go in the home page's JSON-LD too, the ones it shows (markup has to match what people see)
  const home = byUrl.get(root);
  if (home && !home.noindex && options.questions?.length) {
    const shown = oneLine(home.content ?? '').toLowerCase();
    const asked = new Set((home.questions ?? []).map((q) => oneLine(q.question).toLowerCase()));
    const more = options.questions.filter((q) => shown.includes(oneLine(q.question).toLowerCase()) && !asked.has(oneLine(q.question).toLowerCase()));
    if (more.length) home.questions = [...(home.questions ?? []), ...more];
  }

  // each page's Markdown copy (one per URL), unless there's a file of your own there
  const twins = new Map<string, string>();
  let markdown = 0;
  if (options.markdown !== false) {
    for (const { page: found } of entries) {
      const page = byUrl.get(found.url);
      if (!page || page.noindex || twins.has(page.url)) continue;
      const url = markdownUrl(page.url);
      const file = fileFor(dir, root, url);
      if (!file) continue;
      twins.set(page.url, url);
      if ((await exists(file)) && !isPageMarkdown(await readFile(file, 'utf8'), page.url)) continue;
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, pageMarkdown(config, page));
      markdown++;
    }
  }

  // into each page: its JSON-LD where it has none (a page with the <Kutip /> component, or its own, is left alone),
  // and links to its Markdown copy, llms.txt and the feed, where it doesn't link to them already
  let added = 0;
  for (const { file, html, info, page } of entries) {
    if (page.noindex) continue;
    const tags: string[] = [];
    const twin = twins.get(page.url);
    if (twin && !info.markdownAlternate) tags.push(alternate('text/markdown', twin, 'This page in Markdown'));
    if (served('llms.txt') && !info.linksLlmsTxt) tags.push(alternate('text/markdown', absolute(config, 'llms.txt'), `${options.name}, for AI assistants`));
    if (served('feed.xml') && info.feeds.length === 0) tags.push(alternate('application/atom+xml', feedUrl, options.name));
    const addJsonLd = options.jsonLd !== false && !hasJsonLd(html);
    if (addJsonLd) tags.push(`<script type="application/ld+json">${jsonLd(pageGraph(config, byUrl.get(page.url) ?? { ...page, title: cleanTitle(page.title, options.name) }))}</script>`);
    if (tags.length === 0) continue;
    const out = withHead(html, tags.join(''));
    if (!out) continue;
    await writeFile(file, out);
    if (addJsonLd) added++;
  }
  return { pages: config.pages ?? [], written, kept, jsonLd: added, markdown, hints: hints(options), ...(key && written.includes(`${key}.txt`) ? { indexnowKey: key } : {}) };
}
