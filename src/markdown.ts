// A Markdown copy of each page, at the page's own URL with .md added (the
// llms.txt convention: /about/ → /about/index.html.md, /about → /about.md).
// An assistant that opens a page while it answers can read this instead of
// the HTML: no menus, scripts or styling, only the words, under the page's
// title, with the URL to cite.
import type { Page, SiteConfig } from './types.ts';
import { oneLine, pageUrl, withoutTitle } from './util.ts';

/** Where a page's Markdown copy lives: its URL with .md added, or index.html.md for a folder's own page. */
export function markdownUrl(url: string): string {
  const u = new URL(url);
  u.hash = '';
  u.search = '';
  u.pathname += u.pathname.endsWith('/') ? 'index.html.md' : '.md';
  return u.href;
}

/** A page as Markdown: its title, what it's for, the URL to cite, then its text. */
export function pageMarkdown(config: Pick<SiteConfig, 'url'>, page: Page): string {
  const body = withoutTitle(page.content ?? '', page.title);
  const parts = [`# ${oneLine(page.title)}`];
  // (the description, unless the text already says it)
  if (page.description && !oneLine(body).includes(oneLine(page.description))) parts.push(`> ${oneLine(page.description)}`);
  parts.push(`URL: ${pageUrl(config, page)}`);
  if (body) parts.push(body);
  else if (page.headings?.length) parts.push(page.headings.map((h) => `- ${oneLine(h)}`).join('\n'));
  return `${parts.join('\n\n')}\n`;
}

/** Whether a Markdown file is kutip's copy of this page (so a new build may replace it), not one of your own. */
export function isPageMarkdown(text: string, url: string): boolean {
  return /^# \S/.test(text) && text.split('\n', 8).includes(`URL: ${url}`);
}
