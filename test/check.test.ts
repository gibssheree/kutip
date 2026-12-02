import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { check, formatReport, type CheckReport } from '../src/check.ts';
import { jsonLd, llmsTxt, pageGraph, pageMarkdown, robotsTxt, sitemapXml, type SiteConfig } from '../src/index.ts';

/** A fetch that answers from a table of paths, and 404s for the rest. */
function fakeFetch(routes: Record<string, { body: string; type?: string; status?: number; headers?: Record<string, string> }>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const route = routes[url.pathname];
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
  owner: { type: 'Person', name: 'Ada' },
  pages: [{ url: '/', title: 'Ada', description: 'Home', images: ['/og.png'] }],
};

const page = (head: string) => `<!doctype html><html lang="en"><head>${head}</head><body><main><h1>Ada</h1></main></body></html>`;
const goodHead = `<title>Ada</title><meta name="description" content="A mathematician."><link rel="canonical" href="https://ada.example/">
<script type="application/ld+json">${jsonLd(pageGraph(site, { url: '/', title: 'Ada', type: 'ProfilePage' }))}</script>`;

const status = (report: CheckReport) => Object.fromEntries(report.items.map((i) => [i.id, i.status]));

describe('check', () => {
  test('a site with everything passes', async () => {
    const report = await check('ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/llms.txt': { body: llmsTxt(site) },
        '/llms-full.txt': { body: llmsTxt(site) },
        '/index.html.md': { body: pageMarkdown(site, { url: '/', title: 'Ada', content: 'Hello.' }), type: 'text/markdown' },
        '/robots.txt': { body: robotsTxt(site) },
        '/sitemap.xml': { body: sitemapXml(site), type: 'application/xml' },
      }),
    });
    assert.equal(report.url, 'https://ada.example/');
    assert.deepEqual(status(report), { page: 'pass', 'json-ld': 'pass', 'llms.txt': 'pass', 'llms-full.txt': 'pass', markdown: 'pass', sitemap: 'pass', 'robots.txt': 'pass' });
    assert.equal(report.ok, true);
    assert.match(report.items.find((i) => i.id === 'json-ld')?.summary ?? '', /^WebSite, Person, ProfilePage$/);
    assert.match(report.items.find((i) => i.id === 'sitemap')?.summary ?? '', /^1 page, 1 image \(\/sitemap\.xml\)$/);
    assert.match(report.items.find((i) => i.id === 'robots.txt')?.summary ?? '', /^lets in GPTBot, ClaudeBot, PerplexityBot, Google-Extended and 15 more$/);
    assert.match(report.items.find((i) => i.id === 'markdown')?.summary ?? '', /^\d+ B \(\/index\.html\.md\)$/);
    const text = formatReport(report);
    assert.match(text, /^kutip check https:\/\/ada\.example\/\n/);
    assert.match(text, /All good/);
  });

  test('a bare site gets told what to add', async () => {
    const report = await check('https://ada.example', { fetch: fakeFetch({ '/': { body: '<html><body>hi</body></html>', type: 'text/html' } }) });
    assert.deepEqual(status(report), { page: 'warn', 'json-ld': 'fail', 'llms.txt': 'fail', 'llms-full.txt': 'info', markdown: 'info', sitemap: 'fail', 'robots.txt': 'warn' });
    assert.equal(report.ok, false);
    const text = formatReport(report);
    assert.match(text, /To fix \(\d+ things\):/);
    assert.match(text, /Add \/llms\.txt/);
    assert.match(text, /Add \/sitemap\.xml/);
    assert.match(text, /Add JSON-LD/);
    assert.match(text, /Add a meta description/);
    // (the failures come first)
    assert.ok(text.indexOf('JSON-LD:') < text.indexOf('Page:'));
  });

  test('a single-page app that answers every address with its home page', async () => {
    const html = page(goodHead);
    const routes = Object.fromEntries(['/', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap.xml'].map((p) => [p, { body: html, type: 'text/html' }]));
    const report = await check('https://ada.example', { fetch: fakeFetch(routes) });
    const llms = report.items.find((i) => i.id === 'llms.txt');
    assert.equal(llms?.status, 'fail');
    assert.match(llms?.summary ?? '', /web page, not text/);
    assert.equal(status(report)['llms-full.txt'], 'info');
    assert.equal(status(report).sitemap, 'fail');
  });

  test('robots.txt that keeps AI crawlers out', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/robots.txt': { body: 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n' },
      }),
    });
    const robots = report.items.find((i) => i.id === 'robots.txt');
    assert.equal(robots?.status, 'fail');
    assert.match(robots?.summary ?? '', /^keeps out OAI-SearchBot and GPTBot; lets in ClaudeBot, PerplexityBot and Google-Extended$/);
    assert.match(robots?.fixes[0] ?? '', /^Keeps out OAI-SearchBot.*can't cite you/);
    assert.match(robots?.fixes[1] ?? '', /^Keeps out GPTBot \(training\)/);
  });

  test('only training crawlers kept out is a warning, not a failure', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/robots.txt': { body: 'User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n' },
      }),
    });
    assert.equal(status(report)['robots.txt'], 'warn');
  });

  test('a Content-Signal that says no to AI answers is a warning', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/robots.txt': { body: 'User-agent: *\nContent-Signal: search=yes, ai-input=no, ai-train=no\nAllow: /\n' },
      }),
    });
    const robots = report.items.find((i) => i.id === 'robots.txt');
    assert.equal(robots?.status, 'warn');
    assert.deepEqual(robots?.fixes, ['Its Content-Signal says ai-input=no, which asks AI answer engines not to use your pages in their answers. Set it to yes to be cited.']);
  });

  test('the Markdown version the page links to', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(`${goodHead}<link rel="alternate" type="text/markdown" href="/llms.txt"><link rel="alternate" type="text/markdown" href="/home.md">`), type: 'text/html' },
        '/home.md': { body: '# Ada\n\nHello.\n', type: 'text/markdown' },
      }),
    });
    assert.equal(status(report).markdown, 'pass');
    assert.match(report.items.find((i) => i.id === 'markdown')?.summary ?? '', /\(\/home\.md\)$/);
  });

  test('noindex fails the page', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({ '/': { body: page(goodHead), type: 'text/html', headers: { 'x-robots-tag': 'noindex' } } }),
    });
    assert.equal(status(report).page, 'fail');
    assert.match(report.items[0]?.fixes[0] ?? '', /noindex \(X-Robots-Tag header\)/);
  });

  test('JSON-LD that is broken, or missing the owner', async () => {
    const broken = await check('https://ada.example', {
      fetch: fakeFetch({ '/': { body: page('<title>A</title><script type="application/ld+json">{"@type": </script>'), type: 'text/html' } }),
    });
    assert.equal(status(broken)['json-ld'], 'fail');
    assert.match(broken.items[1]?.fixes[0] ?? '', /isn't valid JSON/);

    const partial = await check('https://ada.example', {
      fetch: fakeFetch({ '/': { body: page('<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","isPartOf":{"@id":"https://ada.example/#website"}}</script>'), type: 'text/html' } }),
    });
    const fixes = partial.items[1]?.fixes.join('\n') ?? '';
    assert.equal(status(partial)['json-ld'], 'warn');
    assert.match(fixes, /Add a WebSite node/);
    assert.match(fixes, /Add a Person or Organization/);
    assert.match(fixes, /not on the page \(https:\/\/ada\.example\/#website\)/);
  });

  test('a sitemap index found through robots.txt, not listed there otherwise', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/robots.txt': { body: 'User-agent: *\nAllow: /\nSitemap: https://ada.example/maps/index.xml\n' },
        '/maps/index.xml': { body: '<sitemapindex><sitemap><loc>https://ada.example/maps/0.xml</loc></sitemap></sitemapindex>' },
        '/maps/0.xml': { body: '<urlset><url><loc>https://ada.example/</loc></url><url><loc>https://ada.example/a</loc></url></urlset>' },
      }),
    });
    const sitemap = report.items.find((i) => i.id === 'sitemap');
    assert.equal(sitemap?.status, 'pass');
    assert.equal(sitemap?.summary, '2 pages, in 1 sitemap (/maps/index.xml)');

    const unlisted = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: page(goodHead), type: 'text/html' },
        '/robots.txt': { body: 'User-agent: *\nAllow: /\n' },
        '/sitemap-index.xml': { body: '<sitemapindex><sitemap><loc>https://ada.example/s0.xml</loc></sitemap></sitemapindex>' },
        '/s0.xml': { body: '<urlset><url><loc>https://ada.example/</loc></url></urlset>' },
      }),
    });
    const item = unlisted.items.find((i) => i.id === 'sitemap');
    assert.equal(item?.status, 'warn');
    assert.match(item?.fixes[0] ?? '', /Add "Sitemap: https:\/\/ada\.example\/sitemap-index\.xml" to robots\.txt/);
  });

  test('a home page that only redirects (meta refresh) is followed', async () => {
    const report = await check('https://ada.example', {
      fetch: fakeFetch({
        '/': { body: '<!DOCTYPE html>\n<meta http-equiv="refresh" content="0;url=/en/">', type: 'text/html' },
        '/en/': { body: page(goodHead), type: 'text/html' },
      }),
    });
    assert.equal(report.finalUrl, 'https://ada.example/en/');
    assert.equal(status(report).page, 'pass');
    assert.equal(status(report)['json-ld'], 'pass');
  });

  test('a site that can\'t be reached throws', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await assert.rejects(check('https://ada.example', { fetch: down }), /fetch failed/);
  });
});
