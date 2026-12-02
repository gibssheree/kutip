// kutip check: audits a live site the way an AI answer engine meets it.
// Is there an llms.txt? A sitemap? Valid JSON-LD with the right types? Does
// robots.txt let the AI crawlers in, does its Content-Signal let them use what
// they read, and does the server let them in? Is there a Markdown copy of the
// page? Each answer comes with what to fix, and the whole site gets scored
// four ways (SEO, AEO, GEO, AIO: see audit.ts), with the fixes ordered by
// what they gain.
import { audit, readPage, type Audit, type PageFacts, type SiteFacts, type Status } from './audit.ts';
import { jsonLdTypes } from './html.ts';
import { markdownUrl } from './markdown.ts';
import { CRAWLERS, isAllowed, parseRobots, signalsFor, type Robots } from './robots.ts';

export type { Audit, CrawlerRow, Effort, Metric, PageRow, Pillar, PillarScore, PlanStep, Signal, Status } from './audit.ts';
export { PILLARS, gradeOf, rescore } from './audit.ts';

export interface CheckItem {
  id: 'page' | 'json-ld' | 'llms.txt' | 'llms-full.txt' | 'markdown' | 'sitemap' | 'robots.txt';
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
  /** The scores: overall, SEO, AEO, GEO and AIO, every signal, and a plan. */
  audit: Audit;
}

export interface CheckOptions {
  /** A fetch to use instead of the global one (for tests, or a proxy). */
  fetch?: typeof fetch;
  /** Milliseconds to wait for each request. Defaults to 15000. */
  timeout?: number;
  /** The User-Agent header. */
  userAgent?: string;
  /** Ask the home page again as AI crawlers, to see whether the server lets them in. Defaults to true. */
  probe?: boolean;
  /** How many other pages to read (from the sitemap, or the home page's links). Defaults to 4. */
  sample?: number;
}

/** The AI answer crawlers the server is asked as: one for each of ChatGPT, Claude and Perplexity. */
export const PROBES = ['OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot'] as const;

interface Fetched {
  ok: boolean;
  status: number;
  url: string;
  type: string;
  text: string;
  headers: Headers;
  /** Milliseconds, from asking to the last byte. */
  ms: number;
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

const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|ico|pdf|zip|gz|xml|txt|css|js|json|mp4|mp3|woff2?)$/i;
const bareHost = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** Up to `k` items spread across a list, the first one first. */
function spread<T>(items: T[], k: number): T[] {
  if (items.length <= k) return items;
  const picked = new Set<number>();
  for (let i = 0; i < k; i++) picked.add(Math.floor((i * items.length) / k));
  return [...picked].map((i) => items[i] as T);
}

/** Checks a live site and says what to fix. Never throws for a missing file; only when the site itself can't be reached. */
export async function check(input: string, options: CheckOptions = {}): Promise<CheckReport> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const timeout = options.timeout ?? 15000;
  const userAgent = options.userAgent ?? 'kutip-check (+https://www.npmjs.com/package/kutip)';
  const sampleSize = Math.max(0, Math.min(10, options.sample ?? 4));
  const start = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);

  async function get(url: string, agent = userAgent): Promise<Fetched> {
    const began = performance.now();
    const response = await doFetch(url, { headers: { 'user-agent': agent, accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    let text: string;
    if (/\.gz$/i.test(new URL(response.url || url).pathname) && response.body && !/xml|text/i.test(response.headers.get('content-type') ?? '')) {
      text = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
    } else text = await response.text();
    return { ok: response.ok, status: response.status, url: response.url || url, type: response.headers.get('content-type') ?? '', text, headers: response.headers, ms: performance.now() - began };
  }
  async function tryGet(url: string, agent?: string): Promise<Fetched | undefined> {
    try {
      return await get(url, agent);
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
  const homeFacts = readPage(home.text, finalUrl, { status: home.status, ms: home.ms, headers: home.headers });
  const info = homeFacts.info;

  // (the files, the page's Markdown copy (the one it links to, else its URL with .md added),
  // and the home page asked for again as AI crawlers, all at once)
  const twinUrl = (() => {
    try {
      return info.markdownAlternate ? new URL(info.markdownAlternate, finalUrl).href : markdownUrl(finalUrl);
    } catch {
      return markdownUrl(finalUrl);
    }
  })();
  const [llms, full, robotsFile, twin, ...probed] = await Promise.all([
    tryGet(at('/llms.txt')),
    tryGet(at('/llms-full.txt')),
    tryGet(at('/robots.txt')),
    tryGet(twinUrl),
    ...(options.probe === false ? [] : PROBES.map((token) => tryGet(finalUrl, `Mozilla/5.0 (compatible; ${token}/1.0) ${userAgent}`))),
  ]);
  const probes: SiteFacts['probes'] = options.probe === false ? [] : PROBES.map((token, i) => {
    const r = probed[i];
    if (!r) return { token, result: 'error' as const };
    const facts = r.ok ? readPage(r.text, r.url, { status: r.status }) : undefined;
    return { token, status: r.status, result: !r.ok ? ('blocked' as const) : facts?.challenge ? ('challenge' as const) : ('ok' as const) };
  });

  // ── the page itself
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    const found: string[] = [];
    const noindexHeader = homeFacts.noindex === 'header';
    if (!home.ok) {
      status = 'fail';
      fixes.push(`Answers HTTP ${home.status}. It needs to answer 200.`);
    }
    if (homeFacts.noindex) {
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
  const llmsFacts: SiteFacts['llms'] = { found: Boolean(llms?.ok), html: Boolean(llms?.ok && looksLikeHtml(llms)), title: false, summary: false, links: 0, bytes: 0 };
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
      Object.assign(llmsFacts, { title: /^\s*# \S/.test(text), summary: /^> \S/m.test(text), links, bytes: new TextEncoder().encode(text).length });
      summary = `${kb(text)}, ${plural(links, 'link')}`;
      if (!llmsFacts.title) fixes.push('Start llms.txt with a "# " title.');
      if (!llmsFacts.summary) fixes.push('Add a "> " one-line summary under the title.');
      if (links === 0) fixes.push('List your main pages: [Title](https://…): a line on each.');
      if (text.length > 100_000) fixes.push('Over 100 KB. Keep llms.txt short; the full text goes in llms-full.txt.');
      if (fixes.length) status = 'warn';
    }
    items.push({ id: 'llms.txt', label: 'llms.txt', status, summary, fixes });
  }

  // ── llms-full.txt (optional)
  const fullFound = Boolean(full && full.ok && !looksLikeHtml(full));
  items.push({
    id: 'llms-full.txt',
    label: 'llms-full.txt',
    status: fullFound ? 'pass' : 'info',
    summary: fullFound && full ? kb(full.text) : 'not found (optional)',
    fixes: [],
  });

  // ── the page in Markdown (optional)
  const twinFound = Boolean(twin && twin.ok && !looksLikeHtml(twin) && /\S/.test(twin.text));
  items.push({
    id: 'markdown',
    label: 'Markdown',
    status: twinFound ? 'pass' : 'info',
    summary: twinFound && twin ? `${kb(twin.text)} (${new URL(twin.url).pathname})` : 'no Markdown copy of the page (optional)',
    fixes: [],
  });

  // ── robots.txt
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
        fixes.push(`Keeps out ${list(blockedTraining.map((c) => c.token))} (training), so AI models learn less about you. Fine if you mean it.`);
      }
      // (Content-Signal: what the crawlers that do get in may do with the pages)
      const signals = signalsFor(robots) ?? {};
      if (signals['ai-input'] === 'no') fixes.push('Its Content-Signal says ai-input=no, which asks AI answer engines not to use your pages in their answers. Set it to yes to be cited.');
      if (signals.search === 'no') fixes.push('Its Content-Signal says search=no, which asks search engines not to list your pages.');
      if (status === 'pass' && fixes.length) status = 'warn';
      const key = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'];
      const allowedKey = key.filter((k) => !blocked.some((c) => c.token === k));
      summary = blocked.length === 0
        ? `lets in ${key.join(', ')} and ${CRAWLERS.length - key.length} more`
        : `keeps out ${list(blocked.map((c) => c.token))}${allowedKey.length ? `; lets in ${list(allowedKey)}` : ''}`;
    }
    items.push({ id: 'robots.txt', label: 'robots.txt', status, summary, fixes });
  }

  // ── sitemap
  const sitemapFacts: SiteFacts['sitemap'] = { found: false, urls: 0, inRobots: false };
  const pageUrls: string[] = [];
  {
    const fixes: string[] = [];
    let status: Status = 'pass';
    let summary = 'not found';
    const listed = robots?.sitemaps ?? [];
    // (at most a few: a robots.txt can list dozens of sitemaps; the first that answers wins)
    const candidates = [...new Set([...listed.slice(0, 3), at('/sitemap.xml'), at('/sitemap-index.xml'), at('/sitemap_index.xml')])];
    const answers = await Promise.all(candidates.map((url) => tryGet(url)));
    const hit = answers.find((r) => r?.ok && /<(urlset|sitemapindex)\b/i.test(r.text));
    const found = hit ? { url: hit.url, text: hit.text } : undefined;
    if (!found) {
      status = 'fail';
      fixes.push('Add /sitemap.xml and point to it from robots.txt.');
    } else {
      let urls = 0;
      let images = 0;
      let note = '';
      const lastmods: number[] = [];
      const homeKey = finalUrl.replace(/\/$/, '');
      const count = (xml: string) => {
        urls += (xml.match(/<url>/gi) ?? []).length;
        images += (xml.match(/<image:image>/gi) ?? []).length;
        for (const m of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)) {
          const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(m[1] ?? '')?.[1]?.replace(/&amp;/g, '&');
          const lastmod = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i.exec(m[1] ?? '')?.[1];
          const time = lastmod ? Date.parse(lastmod) : NaN;
          if (Number.isFinite(time)) lastmods.push(time);
          if (loc && loc.replace(/\/$/, '') === homeKey && lastmod) sitemapFacts.homeLastmod = lastmod;
          if (loc && pageUrls.length < 2000) pageUrls.push(loc);
        }
      };
      if (/<sitemapindex\b/i.test(found.text)) {
        const children = [...found.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => (m[1] ?? '').replace(/&amp;/g, '&'));
        const fetched = await Promise.all(children.slice(0, 10).map((child) => tryGet(child)));
        for (const r of fetched) if (r?.ok) count(r.text);
        note = `, in ${plural(children.length, 'sitemap')}${children.length > 10 ? ' (first 10 counted)' : ''}`;
      } else count(found.text);
      const where = new URL(found.url).pathname;
      summary = `${plural(urls, 'page')}${images ? `, ${plural(images, 'image')}` : ''}${note} (${where})`;
      Object.assign(sitemapFacts, { found: true, url: found.url, urls, inRobots: listed.length > 0, ...(lastmods.length ? { newest: new Date(Math.max(...lastmods)).toISOString() } : {}) });
      if (urls === 0) fixes.push(`The sitemap at ${where} lists no pages.`);
      if (robots && listed.length === 0) fixes.push(`Add "Sitemap: ${found.url}" to robots.txt.`);
      if (fixes.length) status = 'warn';
    }
    items.push({ id: 'sitemap', label: 'Sitemap', status, summary, fixes });
  }

  // ── a few other pages, from across the sitemap (or the home page's links)
  const host = bareHost(finalUrl);
  const homeKey = finalUrl.replace(/[#?].*$/, '').replace(/\/$/, '');
  const pool = (urls: string[]) => [...new Set(urls.filter((u) => bareHost(u) === host && !ASSET.test(u.replace(/[#?].*$/, '')) && u.replace(/[#?].*$/, '').replace(/\/$/, '') !== homeKey))];
  const fromSitemap = pool(pageUrls);
  const picked = spread(fromSitemap.length ? fromSitemap : pool(homeFacts.internal), sampleSize);
  const sample: PageFacts[] = (await Promise.all(picked.map(async (url) => {
    const r = await tryGet(url);
    if (!r) return readPage('', url, { status: 0 });
    return readPage(looksLikeHtml(r) ? r.text : '', r.url, { status: r.status, ms: r.ms, headers: r.headers });
  })));

  // (in the order a reader meets them)
  const order: CheckItem['id'][] = ['page', 'json-ld', 'llms.txt', 'llms-full.txt', 'markdown', 'sitemap', 'robots.txt'];
  items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const scores = audit({
    home: homeFacts,
    robots: { found: Boolean(robots), ...(robots ? { parsed: robots } : {}) },
    llms: llmsFacts,
    llmsFull: { found: fullFound, bytes: fullFound && full ? new TextEncoder().encode(full.text).length : 0 },
    markdown: { found: twinFound, bytes: twinFound && twin ? new TextEncoder().encode(twin.text).length : 0 },
    sitemap: sitemapFacts,
    probes,
    sample,
    now: Date.now(),
  });
  return { url: start.href, finalUrl, items, ok: items.every((i) => i.status !== 'fail'), audit: scores };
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
  const a = report.audit;
  const lines = [`${bold('kutip check')} ${report.finalUrl}`, ''];
  if (a) {
    const tint = (n: number) => (n >= 75 ? green : n >= 45 ? yellow : red)(String(n));
    lines.push(`  ${bold('Score')} ${tint(a.score)}/100 (${a.grade})   ${a.pillars.map((p) => `${p.name} ${tint(p.score)}`).join('  ')}`);
    for (const p of a.pillars) if (p.cap) lines.push(dim(`  ${p.name} is held at ${p.cap.at}: ${p.cap.reason}.`));
    lines.push('');
  }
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
  if (a?.plan.length) {
    lines.push('', bold(`To score higher (${a.score} now, ${a.potential} possible), most gain for the work first:`));
    a.plan.slice(0, 5).forEach((step) => lines.push(`  ${green(`+${Math.max(1, Math.round(step.gain))}`.padEnd(4))} ${step.label}: ${step.fix}`));
  }
  return `${lines.join('\n')}\n`;
}
