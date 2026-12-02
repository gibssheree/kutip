import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { audit, curve, readPage, rescore, type Signal } from '../src/audit.ts';
import { check } from '../src/check.ts';
import { jsonLd, llmsTxt, pageGraph, robotsTxt, sitemapXml, type SiteConfig } from '../src/index.ts';

type Route = { body: string; type?: string; status?: number; headers?: Record<string, string> };

/** A fetch that answers from a table of paths (and, for a user agent containing a key of `byAgent`, from that), 404 for the rest. */
function fakeFetch(routes: Record<string, Route>, byAgent: Record<string, Route> = {}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const agent = new Headers(init?.headers).get('user-agent') ?? '';
    const special = Object.entries(byAgent).find(([token]) => agent.includes(token))?.[1];
    const route = special ?? routes[url.pathname];
    const response = route
      ? new Response(route.body, { status: route.status ?? 200, headers: { 'content-type': route.type ?? 'text/plain', ...route.headers } })
      : new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    Object.defineProperty(response, 'url', { value: url.href });
    return response;
  }) as typeof fetch;
}

const site: SiteConfig = {
  name: 'Ada',
  url: 'https://ada.example',
  description: 'A mathematician.',
  owner: { type: 'Person', name: 'Ada Lovelace', url: 'https://ada.example', sameAs: ['https://en.wikipedia.org/wiki/Ada_Lovelace', 'https://github.com/ada', 'https://www.linkedin.com/in/ada'] },
  pages: [
    { url: '/', title: 'Ada Lovelace', description: 'Home', images: ['/og.png'], modified: new Date().toISOString() },
    { url: '/notes', title: 'Notes on the Analytical Engine', description: 'Notes' },
  ],
};

const words = (n: number, from = 'the engine weaves algebraic patterns') => Array.from({ length: n }, (_, i) => from.split(' ')[i % 5]).join(' ');

const goodBody = `<main>
<h1>Ada Lovelace, mathematician</h1>
<p>Ada Lovelace wrote the first published algorithm meant for a machine, in 1843, and saw that computers could do more than sums.</p>
<h2>What did Ada Lovelace write?</h2>
<p>In 1843 she translated Luigi Menabrea's paper on the Analytical Engine and added seven notes, labelled A to G, which were three times longer than the paper itself, about 20,000 words in all.</p>
<h2>Why does Note G matter?</h2>
<ul><li>It gives an algorithm for Bernoulli numbers.</li><li>It is often called the first computer program.</li><li>It ran to 25 steps.</li></ul>
<h2>How is she remembered?</h2>
<p>Ada Lovelace Day, held every October since 2009, celebrates women in science, technology, engineering and maths, with events in over 30 countries.</p>
<blockquote>"That brain of mine is something more than merely mortal, as time will show."</blockquote>
<p>Sources: <a href="https://en.wikipedia.org/wiki/Ada_Lovelace">Wikipedia</a>, <a href="https://www.computerhistory.org/babbage/adalovelace/">Computer History Museum</a>, <a href="https://www.bl.uk/people/ada-lovelace">British Library</a>.</p>
<p>${words(220)}.</p>
<table><tr><td>1815</td><td>Born</td></tr></table>
</main>
<footer><a href="/about">About</a> <a href="/contact">Contact</a> <a href="/notes">Notes</a> <a href="/privacy">Privacy</a></footer>`;

const goodPage = (path = '/', title = 'Ada Lovelace: the first programmer, and her notes') => `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="Ada Lovelace, the mathematician who wrote the first algorithm for a machine: her life, her notes and Note G.">
<link rel="canonical" href="https://ada.example${path}">
<meta property="og:title" content="Ada"><meta property="og:description" content="Ada"><meta property="og:image" content="https://ada.example/og.png"><meta property="og:site_name" content="Ada"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${jsonLd(pageGraph(site, { url: path, title, type: 'ProfilePage' }))}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script>
</head><body>${goodBody}</body></html>`;

const goodRoutes: Record<string, Route> = {
  '/': { body: goodPage(), type: 'text/html', headers: { 'strict-transport-security': 'max-age=31536000' } },
  '/notes': { body: goodPage('/notes', 'Notes on the Analytical Engine | Ada'), type: 'text/html' },
  '/llms.txt': { body: llmsTxt(site) },
  '/llms-full.txt': { body: llmsTxt(site) },
  '/robots.txt': { body: robotsTxt(site) },
  '/sitemap.xml': { body: sitemapXml(site), type: 'application/xml' },
};

const signal = (report: { audit: { signals: Signal[] } }, id: string) => report.audit.signals.find((s) => s.id === id) as Signal;

describe('audit', () => {
  test('curve interpolates between its points and holds at the ends', () => {
    const points = [[0, 0], [10, 1], [20, 0.5]] as const;
    assert.equal(curve(-5, points), 0);
    assert.equal(curve(5, points), 0.5);
    assert.equal(curve(15, points), 0.75);
    assert.equal(curve(99, points), 0.5);
    assert.equal(curve(Number.NaN, points), 0);
  });

  test('readPage finds questions, answers, figures and sources', () => {
    const facts = readPage(goodPage(), 'https://ada.example/', { status: 200 });
    assert.equal(facts.h1, 1);
    assert.equal(facts.sections, 3);
    assert.deepEqual(facts.questions, ['What did Ada Lovelace write?', 'Why does Note G matter?', 'How is she remembered?']);
    assert.equal(facts.answerReady, 3);
    assert.ok(facts.stats >= 4, `figures: ${facts.stats}`);
    assert.equal(facts.sources.count, 3);
    assert.equal(facts.sources.authoritative, 1);
    assert.equal(facts.quotes >= 1, true);
    assert.equal(facts.tables, 1);
    assert.equal(facts.lists, 1);
    assert.deepEqual(facts.trust, { about: true, contact: true, privacy: true });
    assert.ok(facts.readingEase !== undefined);
    assert.equal(facts.shell, false);
    assert.equal(facts.viewport, true);
  });

  test('a complete site scores well, on all four', async () => {
    const report = await check('ada.example', { fetch: fakeFetch(goodRoutes) });
    const a = report.audit;
    assert.deepEqual(a.pillars.map((p) => p.name), ['SEO', 'AEO', 'GEO', 'AIO']);
    for (const p of a.pillars) assert.ok(p.score >= 75, `${p.name} scored ${p.score}`);
    assert.ok(a.score >= 80, `scored ${a.score}`);
    assert.match(a.grade, /^[AB]$/);
    assert.equal(signal(report, 'ai-firewall').value, 'answered all 3 AI crawlers');
    assert.equal(a.pages.length, 2);
    assert.equal(a.pages[1]?.path, '/notes');
    assert.equal(signal(report, 'unique-titles').score, 1);
    assert.ok(a.page.outline.length >= 4);
    assert.match(a.page.preview, /^# Ada Lovelace, mathematician/);
    assert.ok(a.potential >= a.score);
  });

  test('a bare site scores low, and the plan says what gains most', async () => {
    const report = await check('ada.example', { fetch: fakeFetch({ '/': { body: '<html><body><p>hi</p></body></html>', type: 'text/html' } }) });
    const a = report.audit;
    assert.ok(a.score < 45, `scored ${a.score}`);
    assert.equal(a.grade, 'F');
    assert.ok(a.plan.length >= 5);
    // (each step is scored after the ones before it, so the line only goes up)
    for (let i = 1; i < a.plan.length; i++) assert.ok((a.plan[i]?.after ?? 0) >= (a.plan[i - 1]?.after ?? 0));
    assert.ok((a.plan[0]?.gain ?? 0) > 0);
    assert.ok(a.potential > a.score + 20);
    assert.equal(signal(report, 'site-pages').status, 'info');
  });

  test('rescore: nothing fixed is today’s score, and fixing the plan reaches its end', async () => {
    const report = await check('ada.example', { fetch: fakeFetch({ '/': { body: '<html><body><p>hi</p></body></html>', type: 'text/html' } }) });
    const a = report.audit;
    assert.equal(rescore(a.signals, []).score, a.score);
    assert.deepEqual(rescore(a.signals, []).pillars, Object.fromEntries(a.pillars.map((p) => [p.id, p.score])));
    assert.equal(rescore(a.signals, a.plan.map((s) => s.signal)).score, a.plan.at(-1)?.after);
    const one = rescore(a.signals, [a.plan[0]?.signal ?? '']);
    assert.ok(one.score > a.score);
  });

  test('robots.txt that keeps the AI answer crawlers out holds GEO down', async () => {
    const blockAll = 'User-agent: OAI-SearchBot\nUser-agent: ChatGPT-User\nUser-agent: Claude-SearchBot\nUser-agent: Claude-User\nUser-agent: PerplexityBot\nUser-agent: Perplexity-User\nUser-agent: DuckAssistBot\nUser-agent: MistralAI-User\nUser-agent: Meta-ExternalFetcher\nDisallow: /\n\nUser-agent: *\nAllow: /\n';
    const report = await check('ada.example', { fetch: fakeFetch({ ...goodRoutes, '/robots.txt': { body: blockAll } }) });
    const geo = report.audit.pillars.find((p) => p.id === 'geo');
    assert.equal(geo?.score, 25);
    assert.match(geo?.cap?.reason ?? '', /keeps the AI answer crawlers out/);
    assert.equal(signal(report, 'ai-robots').status, 'fail');
    assert.equal(report.audit.plan[0]?.signal, 'ai-robots');
    const row = report.audit.crawlers.find((c) => c.token === 'OAI-SearchBot');
    assert.equal(row?.robots, 'blocked');
    assert.equal(report.audit.crawlers.find((c) => c.token === 'Googlebot')?.robots, 'allowed');
  });

  test('a server that turns AI crawlers away is caught, even when robots.txt allows them', async () => {
    const report = await check('ada.example', { fetch: fakeFetch(goodRoutes, { PerplexityBot: { body: 'Forbidden', status: 403 }, 'OAI-SearchBot': { body: '<html><head><title>Just a moment...</title></head><body></body></html>', type: 'text/html' } }) });
    const s = signal(report, 'ai-firewall');
    assert.equal(s.status, 'fail');
    assert.match(s.value, /turned away OAI-SearchBot and PerplexityBot/);
    assert.match(s.fix ?? '', /a bot check and HTTP 403/);
    assert.equal(report.audit.crawlers.find((c) => c.token === 'PerplexityBot')?.probe?.result, 'blocked');
    assert.equal(report.audit.crawlers.find((c) => c.token === 'Claude-SearchBot')?.probe?.result, 'ok');
  });

  test('an app shell with no text in its HTML is held down', async () => {
    const shell = '<!doctype html><html lang="en"><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
    const report = await check('ada.example', { fetch: fakeFetch({ ...goodRoutes, '/': { body: shell, type: 'text/html' } }) });
    assert.equal(signal(report, 'no-js').score, 0);
    assert.equal(signal(report, 'no-js').value, 'an empty app shell');
    assert.ok((report.audit.pillars.find((p) => p.id === 'geo')?.score ?? 100) <= 35);
  });

  test('noindex caps search, answers and AI', () => {
    const home = readPage(goodPage(), 'https://ada.example/', { status: 200, headers: new Headers({ 'x-robots-tag': 'noindex' }) });
    const a = audit({ home, robots: { found: false }, llms: { found: false, html: false, title: false, summary: false, links: 0, bytes: 0 }, llmsFull: { found: false, bytes: 0 }, sitemap: { found: false, urls: 0, inRobots: false }, probes: [], sample: [], now: Date.now() });
    assert.equal(home.noindex, 'header');
    assert.ok((a.pillars.find((p) => p.id === 'seo')?.score ?? 100) <= 20);
    assert.ok((a.pillars.find((p) => p.id === 'aeo')?.score ?? 100) <= 30);
    assert.equal(a.plan[0]?.signal, 'indexable');
  });
});
