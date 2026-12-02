import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  atomDate,
  atomFeed,
  contentSignal,
  CRAWLERS,
  indexNowKey,
  isIndexNowKey,
  keyFileUrl,
  liveSitemap,
  markdownUrl,
  pageMarkdown,
  parseRobots,
  readHtml,
  readSitemap,
  robotsTxt,
  signalsFor,
  submitIndexNow,
  type SiteConfig,
} from '../src/index.ts';

const site: SiteConfig = {
  name: 'Ada & Co',
  url: 'https://ada.example',
  description: 'Engines, <and> notes.',
  owner: { type: 'Person', name: 'Ada', url: '/about' },
  pages: [
    { url: '/', title: 'Home' },
    { url: '/notes/a', title: 'A', published: '2026-10-01', description: 'First.' },
    { url: '/notes/b', title: 'B & C', published: '2026-11-02T08:00:00+02:00', modified: '2026-11-20' },
    { url: '/notes/hidden', title: 'Hidden', published: '2026-11-03', noindex: true },
    { url: 'https://elsewhere.example/talk', title: 'Talk', published: '2026-11-04' },
  ],
};

describe('robots.txt: crawlers and Content-Signal', () => {
  test('names Common Crawl and the other AI crawlers', () => {
    const tokens = CRAWLERS.map((c) => c.token);
    for (const t of ['CCBot', 'Applebot', 'DuckAssistBot', 'MistralAI-User', 'Meta-ExternalFetcher']) assert.ok(tokens.includes(t), t);
    assert.equal(new Set(tokens.map((t) => t.toLowerCase())).size, tokens.length);
  });

  test('a Content-Signal line in the group, yes to everything unless told otherwise', () => {
    assert.equal(contentSignal(), 'search=yes, ai-input=yes, ai-train=yes');
    assert.match(robotsTxt(site), /^Content-Signal: search=yes, ai-input=yes, ai-train=yes\nAllow: \/$/m);
    assert.match(robotsTxt(site, { signals: { aiTrain: false } }), /^Content-Signal: search=yes, ai-input=yes, ai-train=no$/m);
    assert.doesNotMatch(robotsTxt(site, { signals: false }), /Content-Signal/);
    assert.match(robotsTxt(site, { sitemaps: ['feed.xml'] }), /Sitemap: https:\/\/ada\.example\/sitemap\.xml\nSitemap: https:\/\/ada\.example\/feed\.xml\n$/);
  });

  test('reads a Content-Signal: a crawler\'s own group, else *', () => {
    const robots = parseRobots('User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\n\nUser-agent: GPTBot\nContent-Signal: AI-Input=No\nAllow: /\n');
    assert.deepEqual(signalsFor(robots), { search: 'yes', 'ai-train': 'no' });
    assert.deepEqual(signalsFor(robots, 'gptbot'), { 'ai-input': 'no' });
    assert.equal(signalsFor(parseRobots('User-agent: *\nAllow: /\n')), undefined);
    // (and it's no rule: everything is still allowed)
    assert.equal(robots.groups[0]?.rules.length, 1);
  });
});

describe('Markdown copies of pages', () => {
  test('at the page\'s URL with .md added, or index.html.md for a folder', () => {
    assert.equal(markdownUrl('https://ada.example/'), 'https://ada.example/index.html.md');
    assert.equal(markdownUrl('https://ada.example/about/'), 'https://ada.example/about/index.html.md');
    assert.equal(markdownUrl('https://ada.example/about'), 'https://ada.example/about.md');
    assert.equal(markdownUrl('https://ada.example/a?b=1#c'), 'https://ada.example/a.md');
  });

  test('the title, what it\'s for, the URL to cite, then the text without its own title', () => {
    const md = pageMarkdown(site, { url: '/about', title: 'About', description: 'Who Ada is.', content: '# About\n\nHello.\n\n## Early life\n\nBorn 1815.' });
    assert.equal(md, '# About\n\n> Who Ada is.\n\nURL: https://ada.example/about\n\nHello.\n\n## Early life\n\nBorn 1815.\n');
    // (no description twice, and headings when there's no text)
    assert.equal(pageMarkdown(site, { url: '/x', title: 'X', description: 'Hi.', content: 'Hi. More.' }), '# X\n\nURL: https://ada.example/x\n\nHi. More.\n');
    assert.equal(pageMarkdown(site, { url: '/y', title: 'Y', headings: ['One', 'Two'] }), '# Y\n\nURL: https://ada.example/y\n\n- One\n- Two\n');
  });

  test('a page\'s links to its Markdown copy, llms.txt and its feeds', () => {
    const info = readHtml('<html><head><link rel="alternate" type="text/markdown" href="/llms.txt"><link rel="alternate" type="text/markdown" href="/me.md"><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body></body></html>');
    assert.equal(info.linksLlmsTxt, true);
    assert.equal(info.markdownAlternate, '/me.md');
    assert.deepEqual(info.feeds, ['/rss.xml']);
    const none = readHtml('<html><head><link rel="alternate" type="text/markdown" href="/llms.txt"></head></html>');
    assert.equal(none.markdownAlternate, undefined);
    assert.deepEqual(none.feeds, []);
  });
});

describe('feed.xml', () => {
  const feed = atomFeed(site);

  test('the dated pages on this site, newest first, with escaped text', () => {
    const titles = [...feed.matchAll(/<entry>\n    <title>([^<]*)<\/title>/g)].map((m) => m[1]);
    assert.deepEqual(titles, ['B &amp; C', 'A']); // (not the home page, the noindex one, or the talk elsewhere)
    assert.match(feed, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom" xml:lang="en">\n  <title>Ada &amp; Co<\/title>\n  <subtitle>Engines, &lt;and&gt; notes\.<\/subtitle>/);
    assert.match(feed, /<author>\n    <name>Ada<\/name>\n    <uri>https:\/\/ada\.example\/about<\/uri>\n  <\/author>/);
  });

  test('dates as Atom wants them, the feed updated when its newest entry was', () => {
    assert.match(feed, /<id>https:\/\/ada\.example\/notes\/b<\/id>\n    <link href="https:\/\/ada\.example\/notes\/b"\/>\n    <published>2026-11-02T06:00:00Z<\/published>\n    <updated>2026-11-20T00:00:00Z<\/updated>/);
    assert.match(feed, /<published>2026-10-01T00:00:00Z<\/published>\n    <updated>2026-10-01T00:00:00Z<\/updated>\n    <summary>First\.<\/summary>/);
    assert.match(feed, /^  <updated>2026-11-20T00:00:00Z<\/updated>$/m);
    assert.equal(atomDate('not a date'), undefined);
    assert.equal(atomFeed(site, { limit: 1 }).match(/<entry>/g)?.length, 1);
  });
});

describe('reading a sitemap', () => {
  test('its pages with lastmod, or the sitemaps an index lists', () => {
    const map = readSitemap('<urlset><url><loc>https://a.example/?x=1&amp;y=2</loc><lastmod>2026-11-30</lastmod></url><url><loc> https://a.example/b </loc></url></urlset>');
    assert.deepEqual(map, { pages: [{ url: 'https://a.example/?x=1&y=2', lastmod: '2026-11-30' }, { url: 'https://a.example/b' }], sitemaps: [] });
    assert.deepEqual(readSitemap('<sitemapindex><sitemap><loc>https://a.example/s1.xml</loc></sitemap></sitemapindex>').sitemaps, ['https://a.example/s1.xml']);
  });
});

/** A fetch that answers from a table of URLs (or paths), records what it was sent, and 404s for the rest. */
function fakeFetch(routes: Record<string, { body: string; status?: number }>) {
  const sent: { url: string; init?: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    sent.push({ url: url.href, init });
    const route = routes[url.href] ?? routes[url.pathname];
    const response = route ? new Response(route.body, { status: route.status ?? 200 }) : new Response('Not found', { status: 404 });
    Object.defineProperty(response, 'url', { value: url.href });
    return response;
  }) as typeof fetch;
  return { fn, sent };
}

describe('IndexNow', () => {
  test('a key made from the site\'s address: the same for the build and the ping', async () => {
    const key = await indexNowKey('https://ada.example');
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.equal(await indexNowKey('https://ada.example/'), key);
    assert.notEqual(await indexNowKey('https://other.example'), key);
    assert.ok(isIndexNowKey(key));
    assert.ok(!isIndexNowKey('short'));
    assert.ok(!isIndexNowKey('has spaces in it'));
    assert.equal(keyFileUrl('https://ada.example/docs', key), `https://ada.example/docs/${key}.txt`);
  });

  test('sends the URLs on the site\'s host, with the key and where to find it', async () => {
    const { fn, sent } = fakeFetch({ 'https://api.indexnow.org/indexnow': { body: '', status: 202 } });
    const result = await submitIndexNow('https://ada.example', 'abcdef123456', ['https://ada.example/', 'https://ada.example/a', 'https://ada.example/a', 'https://evil.example/x'], { fetch: fn });
    assert.equal(result.ok, true);
    assert.equal(result.status, 202);
    assert.deepEqual(result.sent, ['https://ada.example/', 'https://ada.example/a']);
    assert.deepEqual(result.skipped, ['https://evil.example/x']);
    assert.match(result.message, /^HTTP 202: accepted/);
    assert.equal(sent[0]?.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(sent[0]?.init?.body)), {
      host: 'ada.example',
      key: 'abcdef123456',
      keyLocation: 'https://ada.example/abcdef123456.txt',
      urlList: ['https://ada.example/', 'https://ada.example/a'],
    });
  });

  test('says what a refusal means, and refuses a bad key itself', async () => {
    const { fn } = fakeFetch({ 'https://api.indexnow.org/indexnow': { body: '', status: 403 } });
    const result = await submitIndexNow('https://ada.example', 'abcdef123456', ['https://ada.example/'], { fetch: fn });
    assert.equal(result.ok, false);
    assert.deepEqual(result.sent, []);
    assert.match(result.message, /^HTTP 403: the key wasn't found/);
    await assert.rejects(submitIndexNow('https://ada.example', 'no', [], { fetch: fn }), /isn't an IndexNow key/);
  });

  test('the live sitemap: the ones robots.txt names, and the sitemaps an index lists', async () => {
    const { fn } = fakeFetch({
      '/robots.txt': { body: 'User-agent: *\nAllow: /\nSitemap: https://ada.example/maps/index.xml\n' },
      '/maps/index.xml': { body: '<sitemapindex><sitemap><loc>https://ada.example/maps/0.xml</loc></sitemap><sitemap><loc>https://ada.example/maps/1.xml</loc></sitemap></sitemapindex>' },
      '/maps/0.xml': { body: '<urlset><url><loc>https://ada.example/</loc><lastmod>2026-11-30</lastmod></url></urlset>' },
      '/maps/1.xml': { body: '<urlset><url><loc>https://ada.example/a</loc></url><url><loc>https://ada.example/</loc></url></urlset>' },
    });
    assert.deepEqual(await liveSitemap('https://ada.example', { fetch: fn }), [{ url: 'https://ada.example/', lastmod: '2026-11-30' }, { url: 'https://ada.example/a' }]);
  });

  test('the live sitemap, found at the usual addresses when robots.txt names none', async () => {
    const { fn, sent } = fakeFetch({
      '/sitemap-index.xml': { body: '<sitemapindex><sitemap><loc>https://ada.example/s0.xml</loc></sitemap></sitemapindex>' },
      '/s0.xml': { body: '<urlset><url><loc>https://ada.example/x</loc></url></urlset>' },
      '/sitemap_index.xml': { body: '<urlset><url><loc>https://ada.example/not-this-one</loc></url></urlset>' },
    });
    assert.deepEqual(await liveSitemap('https://ada.example', { fetch: fn }), [{ url: 'https://ada.example/x' }]);
    assert.ok(!sent.some((s) => s.url.endsWith('/sitemap_index.xml')), 'stops at the first one found');
  });
});
