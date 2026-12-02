// feed.xml: an Atom feed of the pages that say when they were published,
// newest first. Feed readers, and the crawlers that watch feeds for what's
// new, find a new post here first; Google and Bing also read a feed as a
// sitemap, so robots.txt lists it as one.
import type { Page, SiteConfig } from './types.ts';
import { absolute, escapeXml, oneLine, pageUrl, siteRoot, visiblePages } from './util.ts';

export interface FeedOptions {
  /** How many pages, newest first. Defaults to 50. */
  limit?: number;
  /** The feed's own address. Defaults to feed.xml at the site's root. */
  path?: string;
}

/** A date as Atom wants it (RFC 3339): a day alone is midnight UTC. */
export function atomDate(value: string | Date | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = typeof value === 'string' ? value.trim() : undefined;
  const date = text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().replace(/\.\d+Z$/, 'Z');
}

/** The pages that go in the feed: on this site, with a publish date, newest first. */
export function feedPages(config: SiteConfig, options: Pick<FeedOptions, 'limit'> = {}): Page[] {
  const root = siteRoot(config);
  return visiblePages(config)
    .filter((page) => pageUrl(config, page).startsWith(root) && atomDate(page.published))
    .sort((a, b) => (atomDate(b.published) ?? '').localeCompare(atomDate(a.published) ?? ''))
    .slice(0, options.limit ?? 50);
}

/** The site's Atom feed of its dated pages: their title, address, dates and description. */
export function atomFeed(config: SiteConfig, options: FeedOptions = {}): string {
  const root = siteRoot(config);
  const pages = feedPages(config, options);
  const updated = (page: Page) => atomDate(page.modified) ?? atomDate(page.published) ?? '';
  const latest = pages.map(updated).sort().at(-1) ?? atomDate(new Date());
  const owner = config.owner;
  const ownerUrl = owner?.url ? absolute(config, owner.url) : root;
  const x = (s: string) => escapeXml(oneLine(s));
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${x(config.language ?? 'en')}">`,
    `  <title>${x(config.name)}</title>`,
    ...(config.description ? [`  <subtitle>${x(config.description)}</subtitle>`] : []),
    `  <id>${x(root)}</id>`,
    `  <link href="${x(root)}"/>`,
    `  <link rel="self" type="application/atom+xml" href="${x(absolute(config, options.path ?? 'feed.xml'))}"/>`,
    `  <updated>${latest}</updated>`,
    `  <author>\n    <name>${x(owner?.name ?? config.name)}</name>\n    <uri>${x(ownerUrl)}</uri>\n  </author>`,
  ];
  for (const page of pages) {
    const url = x(pageUrl(config, page));
    lines.push(
      '  <entry>',
      `    <title>${x(page.title)}</title>`,
      `    <id>${url}</id>`,
      `    <link href="${url}"/>`,
      `    <published>${atomDate(page.published)}</published>`,
      `    <updated>${updated(page)}</updated>`,
      ...(page.description ? [`    <summary>${x(page.description)}</summary>`] : []),
      '  </entry>',
    );
  }
  lines.push('</feed>');
  return `${lines.join('\n')}\n`;
}
