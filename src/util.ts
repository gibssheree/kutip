import type { Image, Page, SiteConfig } from './types.ts';

/** The site's home page URL, always with a trailing slash: `https://example.com/`. */
export function siteRoot(config: Pick<SiteConfig, 'url'>): string {
  const url = new URL(config.url);
  url.hash = '';
  url.search = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

/** A full URL for a path on the site (a full URL is kept as it is). */
export function absolute(config: Pick<SiteConfig, 'url'>, path: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return path;
  const root = siteRoot(config);
  // ('/about' stays under a site that lives in a sub-folder: https://example.com/docs/ + /about → /docs/about)
  const base = new URL(root);
  if (path.startsWith('/') && base.pathname !== '/') return new URL(base.pathname.replace(/\/$/, '') + path, base).href;
  return new URL(path, root).href;
}

/** The page's URL, in full. */
export const pageUrl = (config: Pick<SiteConfig, 'url'>, page: Pick<Page, 'url'>) => absolute(config, page.url);

export function imageOf(config: Pick<SiteConfig, 'url'>, image: string | Image): Image {
  return typeof image === 'string' ? { url: absolute(config, image) } : { ...image, url: absolute(config, image.url) };
}

/** An ISO date (`2026-11-30`) or full date-time, as it was given, or from a Date. */
export function isoDate(value: string | Date | undefined, withTime = false): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  if (Number.isNaN(value.getTime())) return undefined;
  const iso = value.toISOString().replace(/\.\d+Z$/, 'Z');
  return withTime ? iso : iso.slice(0, 10);
}

export const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Collapses whitespace and line breaks into single spaces. */
export const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Markdown without a first heading that only repeats the page's title (the title is already said). */
export function withoutTitle(markdown: string, title: string): string {
  const lines = markdown.trim().split('\n');
  const first = lines.findIndex((l) => l.trim() !== '');
  const line = lines[first] ?? '';
  if (first >= 0 && /^#{1,6}\s/.test(line) && oneLine(line.replace(/^#+\s*/, '')).toLowerCase() === oneLine(title).toLowerCase()) lines.splice(first, 1);
  return lines.join('\n').trim();
}

/** Drops undefined values and empty arrays, so the JSON stays small. */
export function compact<T extends Record<string, unknown>>(object: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  return out as T;
}

/** Pages people and crawlers should see: not noindex, one per URL (the first wins). */
export function visiblePages(config: SiteConfig): Page[] {
  const seen = new Set<string>();
  const out: Page[] = [];
  for (const page of config.pages ?? []) {
    if (page.noindex) continue;
    const url = pageUrl(config, page);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(page);
  }
  return out;
}
