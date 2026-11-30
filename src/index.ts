// kutip: make a website easy for AI answer engines and search to read and
// cite. Framework-free: a site's config and pages in; llms.txt, llms-full.txt,
// sitemap.xml and schema.org JSON-LD out. Runs anywhere (no Node built-ins).
import { readHtml } from './html.ts';
import { llmsFullTxt, llmsTxt } from './llms.ts';
import { sitemapXml, type SitemapOptions } from './sitemap.ts';
import type { Image, Page } from './types.ts';
import { oneLine } from './util.ts';

export type * from './types.ts';
export { llmsTxt, llmsFullTxt } from './llms.ts';
export { sitemapXml, type SitemapOptions } from './sitemap.ts';
export { pageGraph, siteNodes, breadcrumbsFor, ids, jsonLd, type Crumb, type PageGraphOptions } from './schema.ts';
export { robotsTxt, parseRobots, isAllowed, CRAWLERS, type Crawler, type Robots, type RobotsOptions } from './robots.ts';
export { readHtml, toMarkdown, jsonLdTypes, decodeEntities, type HtmlInfo } from './html.ts';
export { absolute, siteRoot } from './util.ts';

/** The files kutip writes, by name. */
export interface SiteFiles {
  'llms.txt': string;
  'llms-full.txt': string;
  'sitemap.xml': string;
}

/** All three files for a site at once. */
export function generate(config: import('./types.ts').SiteConfig, options: SitemapOptions = {}): SiteFiles {
  return {
    'llms.txt': llmsTxt(config),
    'llms-full.txt': llmsFullTxt(config),
    'sitemap.xml': sitemapXml(config, options),
  };
}

/** "About me | Ada Lovelace" → "About me", when the site is called Ada Lovelace. */
export function cleanTitle(title: string, siteName?: string): string {
  const t = oneLine(title);
  if (!siteName) return t;
  const name = siteName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sep = '\\s+[|\\-–—·:•]\\s+';
  const stripped = t.replace(new RegExp(`${sep}${name}$`, 'i'), '').replace(new RegExp(`^${name}${sep}`, 'i'), '');
  return stripped || t;
}

export interface FromHtmlOptions {
  /** The site's name, to take off the end of page titles ("About | Site" → "About"). */
  siteName?: string;
  /** The site's address: a canonical URL on another site is ignored. */
  siteUrl?: string;
}

/**
 * A Page from built HTML: its title, description, canonical URL (when it has
 * one on this site), headings, text, pictures, dates and language.
 */
export function pageFromHtml(html: string, url: string, options: FromHtmlOptions = {}): Page {
  const info = readHtml(html, url);
  let pageUrl = url;
  if (info.canonical) {
    try {
      const canonical = new URL(info.canonical, url);
      // (/index and /index.html are the folder's own page: /)
      canonical.pathname = canonical.pathname.replace(/\/index(\.html?)?$/, '/');
      if (!options.siteUrl || canonical.origin === new URL(options.siteUrl).origin) pageUrl = canonical.href;
    } catch {}
  }
  const resolve = (src: string) => {
    try {
      return new URL(src, pageUrl).href;
    } catch {
      return src;
    }
  };
  const images: Image[] = [];
  if (info.image) images.push({ url: resolve(info.image) });
  for (const img of info.images) images.push({ url: resolve(img.src), ...(img.alt ? { alt: img.alt } : {}) });
  const title = info.title ?? info.headings.find((h) => h.level === 1)?.text ?? new URL(pageUrl).pathname;
  const page: Page = { url: pageUrl, title: cleanTitle(title, options.siteName) };
  if (info.description) page.description = info.description;
  const headings = info.headings.filter((h) => h.level <= 2).map((h) => h.text);
  if (headings.length) page.headings = headings;
  if (info.markdown) page.content = info.markdown;
  if (images.length) page.images = images;
  if (info.modified) page.modified = info.modified;
  if (info.published) page.published = info.published;
  if (info.language) page.language = info.language;
  if (info.noindex) page.noindex = true;
  return page;
}
