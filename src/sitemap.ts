// sitemap.xml: every public page, with when it last changed and the pictures
// on it (so they can turn up in image search under the page's name).
import type { SiteConfig } from './types.ts';
import { escapeXml, imageOf, isoDate, pageUrl, siteRoot, visiblePages } from './util.ts';

export interface SitemapOptions {
  /** The date for pages that don't have their own `modified` (such as the build date). Leave it out to skip lastmod for them. */
  lastmod?: string | Date;
}

/** The site's sitemap.xml, with image entries. Pages marked noindex, and pages on other sites, are left out. */
export function sitemapXml(config: SiteConfig, options: SitemapOptions = {}): string {
  const root = siteRoot(config);
  const own = visiblePages(config).filter((page) => pageUrl(config, page).startsWith(root));
  const urls = own.map((page) => {
    const lines = [`    <loc>${escapeXml(pageUrl(config, page))}</loc>`];
    const lastmod = isoDate(page.modified ?? options.lastmod);
    if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    const seen = new Set<string>();
    for (const image of page.images ?? []) {
      const { url } = imageOf(config, image);
      if (seen.has(url)) continue;
      seen.add(url);
      lines.push(`    <image:image><image:loc>${escapeXml(url)}</image:loc></image:image>`);
    }
    return `  <url>\n${lines.join('\n')}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join('\n')}
</urlset>
`;
}
