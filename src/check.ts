// kutip check: audits a live site the way an AI answer engine meets it.
// Is there an llms.txt? A sitemap? Valid JSON-LD with the right types? Does
// robots.txt let the AI crawlers in? Each answer comes with what to fix.
import { jsonLdTypes, readHtml } from './html.ts';
import { CRAWLERS, isAllowed, parseRobots, type Robots } from './robots.ts';

export type Status = 'pass' | 'warn' | 'fail' | 'info';

export interface CheckItem {
  id: 'page' | 'json-ld' | 'llms.txt' | 'llms-full.txt' | 'sitemap' | 'robots.txt';
  label: string;
  status: Status;
  /** One line: what was found. */
  summary: string;
  /** What to do about it, if anything. */
  fixes: string[];
}

export interface CheckReport {
  /** The address checked. */
  url: string;
  /** Where it ended up, after redirects. */
  finalUrl: string;
  items: CheckItem[];
  /** True when nothing failed (warnings are fine). */
  ok: boolean;
}

export interface CheckOptions {
  /** A fetch to use instead of the global one (for tests, or a proxy). */
  fetch?: typeof fetch;
  /** Milliseconds to wait for each request. Defaults to 15000. */
  timeout?: number;
  /** The User-Agent header. */
  userAgent?: string;
}

interface Fetched {
  ok: boolean;
  status: number;
  url: string;
  type: string;
  text: string;
  headers: Headers;
}

const looksLikeHtml = (r: Fetched) => /html/i.test(r.type) || /^\s*(<!doctype html|<html)/i.test(r.text);
const kb = (text: string) => {
  const bytes = new TextEncoder().encode(text).length;
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));

const OWNER_TYPES = new Set(['Person', 'Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'OnlineStore', 'NGO', 'EducationalOrganization', 'NewsMediaOrganization', 'GovernmentOrganization', 'ResearchOrganization', 'SportsOrganization', 'MedicalOrganization', 'Store', 'Restaurant', 'ProfessionalService']);

function referencesResolve(jsonLd: unknown[]): string[] {
  const defined = new Set<string>();
  const used = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    const id = record['@id'];
    const keys = Object.keys(record);
    if (typeof id === 'string') {
      if (keys.length === 1) used.add(id);
      else defined.add(id);
    }
    for (const [k, v] of Object.entries(record)) if (k !== '@context' && v && typeof v === 'object') visit(v);
  };
  jsonLd.forEach(visit);
  return [...used].filter((id) => !defined.has(id));
}

/** Checks a live site and says what to fix. Never throws for a missing file; only when the site itself can't be reached. */
export async function check(input: string, options: CheckOptions = {}): Promise<CheckReport> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeout = options.timeout ?? 15000;
  const userAgent = options.userAgent ?? 'kutip-check (+https://www.npmjs.com/package/kutip)';
  const start = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);

  async function get(url: string): Promise<Fetched> {
    const response = await doFetch(url, { headers: { 'user-agent': userAgent, accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    let text: string;
    if (/\.gz$/i.test(new URL(response.url || url).pathname) && response.body && !/xml|text/i.test(response.headers.get('content-type') ?? '')) {
      text = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
    } else text = await response.text();
    return { ok: response.ok, status: response.status, url: response.url || url, type: response.headers.get('content-type') ?? '', text, headers: response.headers };
  }
  async function tryGet(url: string): Promise<Fetched | undefined> {
    try {
      return await get(url);
    } catch {
      return undefined;
    }
  }

  let home = await get(start.href);
  // (a home page that only redirects, <meta http-equiv="refresh" content="0;url=/en/">: check where it goes)
  for (let hop = 0; hop < 3; hop++) {
    const refresh = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/i.exec(home.text)?.[0];
    const target = refresh && /content\s*=\s*["']?\s*\d*\s*;?\s*url\s*=\s*['"]?([^"'>\s]+)/i.exec(refresh)?.[1];
    if (!target) break;
    home = await get(new URL(target, home.url).href);
  }
  const finalUrl = home.url;
  const origin = new URL(finalUrl).origin;
  const at = (path: string) => new URL(path, origin).href;
  const items: CheckItem[] = [];

  // ── the page itself
  const info = readHtml(home.text, finalUrl);
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    const found: string[] = [];
    const noindexHeader = /noindex/i.test(home.headers.get('x-robots-tag') ?? '');
    if (!home.ok) {
      status = 'fail';
      fixes.push(`Answers HTTP ${home.status}. It needs to answer 200.`);
    }
    if (info.noindex || noindexHeader) {
      status = 'fail';
      fixes.push(`Says noindex (${noindexHeader ? 'X-Robots-Tag header' : 'robots meta tag'}), so it's left out of search and answers. Remove it.`);
    }
    if (info.title) found.push('title');
    else fixes.push('Add a <title>.');
    if (info.description) found.push('description');
    else fixes.push('Add a meta description: a sentence or two on who or what this is.');
    if (info.canonical) {
      found.push('canonical');
      try {
        if (new URL(info.canonical, finalUrl).origin !== origin) fixes.push(`The canonical URL points to another site (${info.canonical}).`);
      } catch {
        fixes.push(`The canonical URL isn't valid (${info.canonical}).`);
      }
    } else fixes.push('Add a canonical link to the page\'s own URL.');
    if (info.language) found.push('language');
    else fixes.push('Add a language: <html lang="en">.');
    if (status === 'pass' && fixes.length) status = 'warn';
    items.push({ id: 'page', label: 'Page', status, summary: found.length ? list(found) : 'no title, description, canonical or language', fixes });
  }

  // ── JSON-LD
  {
    const types = jsonLdTypes(info.jsonLd);
    const fixes: string[] = [];
    let status: Status = 'pass';
    const main = jsonLdTypes(info.jsonLd, { nested: false });
    let summary = main.length ? main.join(', ') : 'none';
    if (info.jsonLdErrors.length) {
      status = 'fail';
      fixes.push(`${plural(info.jsonLdErrors.length, 'JSON-LD block isn\'t', 'JSON-LD blocks aren\'t')} valid JSON (${info.jsonLdErrors[0]}).`);
    }
    if (info.jsonLd.length === 0) {
      status = 'fail';
      if (!info.jsonLdErrors.length) summary = 'none found';
      fixes.push('Add JSON-LD: a WebSite, its owner (Person or Organization) and the page.');
    } else {
      const contexts = JSON.stringify(info.jsonLd.map((n) => (n && typeof n === 'object' ? (n as Record<string, unknown>)['@context'] : undefined)));
      if (!/schema\.org/i.test(contexts)) fixes.push('Set "@context": "https://schema.org".');
      if (!types.includes('WebSite')) fixes.push('Add a WebSite node.');
      if (!types.some((t) => OWNER_TYPES.has(t))) fixes.push('Add a Person or Organization node, with sameAs links to its profiles.');
      if (!types.some((t) => /Page$/.test(t))) fixes.push('Add a node for the page (WebPage, ProfilePage…).');
      const dangling = referencesResolve(info.jsonLd);
      if (dangling.length) fixes.push(`${plural(dangling.length, 'reference points', 'references point')} at an @id not on the page (${dangling.slice(0, 2).join(', ')}).`);
      if (status === 'pass' && fixes.length) status = 'warn';
    }
    items.push({ id: 'json-ld', label: 'JSON-LD', status, summary, fixes });
  }

  // ── llms.txt
  const llms = await tryGet(at('/llms.txt'));
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    let summary: string;
    if (!llms || !llms.ok) {
      status = 'fail';
      summary = llms ? `not found (HTTP ${llms.status})` : 'could not be fetched';
      fixes.push('Add /llms.txt: a # title, a > one-line summary, then links to your pages.');
    } else if (looksLikeHtml(llms)) {
      status = 'fail';
      summary = 'answers with a web page, not text';
      fixes.push('/llms.txt sends back a web page. Serve a Markdown file there.');
    } else {
      const text = llms.text;
      const links = (text.match(/\[[^\]]*\]\([^)]+\)/g) ?? []).length;
      summary = `${kb(text)}, ${plural(links, 'link')}`;
      if (!/^\s*# \S/.test(text)) fixes.push('Start llms.txt with a "# " title.');
      if (!/^> \S/m.test(text)) fixes.push('Add a "> " one-line summary under the title.');
      if (links === 0) fixes.push('List your main pages: [Title](https://…): a line on each.');
      if (text.length > 100_000) fixes.push('Over 100 KB. Keep llms.txt short; the full text goes in llms-full.txt.');
      if (fixes.length) status = 'warn';
    }
    items.push({ id: 'llms.txt', label: 'llms.txt', status, summary, fixes });
  }

  // ── llms-full.txt (optional)
  {
    const full = await tryGet(at('/llms-full.txt'));
    const found = full && full.ok && !looksLikeHtml(full);
    items.push({
      id: 'llms-full.txt',
      label: 'llms-full.txt',
      status: found ? 'pass' : 'info',
      summary: found ? kb(full.text) : 'not found (optional)',
      fixes: [],
    });
  }

  // ── robots.txt
  const robotsFile = await tryGet(at('/robots.txt'));
  let robots: Robots | undefined;
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    let summary: string;
    if (!robotsFile || !robotsFile.ok || looksLikeHtml(robotsFile)) {
      status = 'warn';
      summary = robotsFile?.ok ? 'answers with a web page, not text' : 'not found';
      fixes.push('Add /robots.txt with a "Sitemap:" line.');
    } else {
      robots = parseRobots(robotsFile.text);
      const path = new URL(finalUrl).pathname;
      const blocked = CRAWLERS.filter((c) => !isAllowed(robots as Robots, c.token, path));
      const blockedAnswers = blocked.filter((c) => c.use !== 'training');
      const blockedTraining = blocked.filter((c) => c.use === 'training');
      if (blockedAnswers.length) {
        status = 'fail';
        fixes.push(`Keeps out ${list(blockedAnswers.map((c) => c.token))}, which ${blockedAnswers.length === 1 ? 'answers' : 'answer'} questions and search. Allow ${blockedAnswers.length === 1 ? 'it, or it' : 'them, or they'} can't cite you.`);
      }
      if (blockedTraining.length) {
        if (status === 'pass') status = 'warn';
        fixes.push(`Keeps out ${list(blockedTraining.map((c) => c.token))} (training). Fine if you mean it.`);
      }
      const key = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'];
      const allowedKey = key.filter((k) => !blocked.some((c) => c.token === k));
      summary = blocked.length === 0
        ? `lets in ${key.join(', ')} and ${CRAWLERS.length - key.length} more`
        : `keeps out ${list(blocked.map((c) => c.token))}${allowedKey.length ? `; lets in ${list(allowedKey)}` : ''}`;
    }
    items.push({ id: 'robots.txt', label: 'robots.txt', status, summary, fixes });
  }

  // ── sitemap
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    let summary = 'not found';
    const listed = robots?.sitemaps ?? [];
    // (at most a few: a robots.txt can list dozens of sitemaps)
    const candidates = [...new Set([...listed.slice(0, 3), at('/sitemap.xml'), at('/sitemap-index.xml'), at('/sitemap_index.xml')])];
    let found: { url: string; text: string } | undefined;
    for (const url of candidates) {
      const r = await tryGet(url);
      if (r?.ok && /<(urlset|sitemapindex)\b/i.test(r.text)) {
        found = { url: r.url, text: r.text };
        break;
      }
    }
    if (!found) {
      status = 'fail';
      fixes.push('Add /sitemap.xml and point to it from robots.txt.');
    } else {
      let urls = 0;
      let images = 0;
      let note = '';
      const count = (xml: string) => {
        urls += (xml.match(/<url>/gi) ?? []).length;
        images += (xml.match(/<image:image>/gi) ?? []).length;
      };
      if (/<sitemapindex\b/i.test(found.text)) {
        const children = [...found.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => (m[1] ?? '').replace(/&amp;/g, '&'));
        for (const child of children.slice(0, 10)) {
          const r = await tryGet(child);
          if (r?.ok) count(r.text);
        }
        note = `, in ${plural(children.length, 'sitemap')}${children.length > 10 ? ' (first 10 counted)' : ''}`;
      } else count(found.text);
      const where = new URL(found.url).pathname;
      summary = `${plural(urls, 'page')}${images ? `, ${plural(images, 'image')}` : ''}${note} (${where})`;
      if (urls === 0) fixes.push(`The sitemap at ${where} lists no pages.`);
      if (robots && listed.length === 0) fixes.push(`Add "Sitemap: ${found.url}" to robots.txt.`);
      if (fixes.length) status = 'warn';
    }
    items.push({ id: 'sitemap', label: 'Sitemap', status, summary, fixes });
  }

  // (in the order a reader meets them)
  const order: CheckItem['id'][] = ['page', 'json-ld', 'llms.txt', 'llms-full.txt', 'sitemap', 'robots.txt'];
  items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { url: start.href, finalUrl, items, ok: items.every((i) => i.status !== 'fail') };
}

/** The report as plain text, for a terminal. */
export function formatReport(report: CheckReport, { color = false }: { color?: boolean } = {}): string {
  const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const green = paint('32');
  const yellow = paint('33');
  const red = paint('31');
  const dim = paint('2');
  const bold = paint('1');
  const mark: Record<Status, string> = { pass: green('✓'), warn: yellow('!'), fail: red('✗'), info: dim('·') };
  const width = Math.max(...report.items.map((i) => i.label.length)) + 2;
  const lines = [`${bold('kutip check')} ${report.finalUrl}`, ''];
  for (const item of report.items) lines.push(`  ${mark[item.status]} ${item.label.padEnd(width)}${item.status === 'info' ? dim(item.summary) : item.summary}`);
  const fixes = report.items.flatMap((i) => i.fixes.map((f) => ({ status: i.status, label: i.label, text: f })));
  lines.push('');
  if (fixes.length === 0) {
    lines.push(green('All good: AI answer engines and search can read and cite this site.'));
  } else {
    const failing = report.items.filter((i) => i.status === 'fail').length;
    lines.push(bold(failing ? `To fix (${plural(fixes.length, 'thing')}):` : `Worth a look (${plural(fixes.length, 'thing')}):`));
    fixes
      .sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1))
      .forEach((f, i) => lines.push(`  ${i + 1}. ${f.label}: ${f.text}`));
    lines.push('', dim('Kutip writes llms.txt, sitemap.xml and JSON-LD for you: https://www.npmjs.com/package/kutip'));
  }
  return `${lines.join('\n')}\n`;
}
