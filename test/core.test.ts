import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  absolute,
  breadcrumbsFor,
  cleanTitle,
  generate,
  ids,
  isAllowed,
  jsonLd,
  jsonLdTypes,
  llmsFullTxt,
  llmsTxt,
  pageFromHtml,
  pageGraph,
  parseRobots,
  readHtml,
  robotsTxt,
  sitemapXml,
  toMarkdown,
  type SiteConfig,
  type Thing,
} from '../src/index.ts';

const site: SiteConfig = {
  name: 'Ada Lovelace',
  url: 'https://ada.example',
  description: 'Mathematician and writer, the first to publish an algorithm for a machine.',
  owner: {
    type: 'Person',
    name: 'Ada Lovelace',
    jobTitle: 'Mathematician',
    sameAs: ['https://github.com/ada'],
    address: { locality: 'London', country: 'GB' },
    worksFor: { type: 'Organization', name: 'Analytical Engines Ltd', url: 'https://engines.example' },
  },
  pages: [
    { url: '/', title: 'Ada Lovelace', description: 'Home.' },
    { url: '/about', title: 'About', description: 'Who Ada is.' },
    { url: '/notes/engine', title: 'Notes on the Engine', section: 'Notes', description: 'Note G.', images: ['/img/engine.png', { url: 'https://cdn.example/b.jpg', alt: 'B' }], modified: '2026-11-01' },
    { url: '/drafts/x', title: 'Draft', noindex: true },
    { url: '/colophon', title: 'Colophon', optional: true },
  ],
  sections: [{ title: 'Projects', text: 'Things Ada made.', links: [{ title: 'Engine', url: 'https://engines.example', description: 'A machine.' }] }],
  questions: [{ question: 'Who is Ada?', answer: 'A mathematician.' }],
};

describe('llms.txt', () => {
  const text = llmsTxt(site);

  test('opens with the name, the summary and facts from the owner', () => {
    assert.ok(text.startsWith('# Ada Lovelace\n\n> Mathematician and writer'));
    assert.match(text, /^- Role: Mathematician$/m);
    assert.match(text, /^- Works at: \[Analytical Engines Ltd\]\(https:\/\/engines\.example\)$/m);
    assert.match(text, /^- Elsewhere: https:\/\/github\.com\/ada$/m);
  });

  test('lists hand-written sections, then pages by section, with full URLs', () => {
    assert.ok(text.indexOf('## Projects') < text.indexOf('## Pages'));
    assert.match(text, /## Pages\n\n- \[Ada Lovelace\]\(https:\/\/ada\.example\/\): Home\.\n- \[About\]\(https:\/\/ada\.example\/about\): Who Ada is\./);
    assert.match(text, /## Notes\n\n- \[Notes on the Engine\]\(https:\/\/ada\.example\/notes\/engine\): Note G\./);
  });

  test('leaves out noindex pages, ends with questions then Optional', () => {
    assert.doesNotMatch(text, /Draft/);
    assert.ok(text.indexOf('## Questions people ask') < text.indexOf('## Optional'));
    assert.match(text, /## Optional\n\n- \[Colophon\]\(https:\/\/ada\.example\/colophon\)\n$/);
  });

  test('uses the config\'s own facts instead of the owner\'s', () => {
    const own = llmsTxt({ ...site, facts: ['Born: 1815'] });
    assert.match(own, /^- Born: 1815$/m);
    assert.doesNotMatch(own, /Role:/);
  });

  test('merges a hand-written section with pages of the same name', () => {
    const merged = llmsTxt({ ...site, sections: [{ title: 'notes', links: [{ title: 'Elsewhere', url: 'https://x.example' }] }] });
    assert.equal(merged.match(/## notes/gi)?.length, 1);
    assert.match(merged, /- \[Elsewhere\]\(https:\/\/x\.example\)\n- \[Notes on the Engine\]/);
  });
});

describe('llms-full.txt', () => {
  test('has every page in full, headings moved under the page\'s own', () => {
    const full = llmsFullTxt({
      ...site,
      pages: [{ url: '/about', title: 'About', content: '# About\n\nHello.\n\n## Early life\n\n```\n# not a heading\n```' }],
    });
    assert.match(full, /## About\n\nURL: https:\/\/ada\.example\/about\n\nHello\.\n\n#### Early life/);
    assert.match(full, /```\n# not a heading\n```/);
    assert.doesNotMatch(full, /### About/);
  });
});

describe('sitemap.xml', () => {
  const xml = sitemapXml(site, { lastmod: '2026-11-30' });

  test('lists visible pages with lastmod and image entries', () => {
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9" xmlns:image=/);
    assert.equal(xml.match(/<url>/g)?.length, 4);
    assert.match(xml, /<loc>https:\/\/ada\.example\/notes\/engine<\/loc>\n    <lastmod>2026-11-01<\/lastmod>\n    <image:image><image:loc>https:\/\/ada\.example\/img\/engine\.png<\/image:loc><\/image:image>\n    <image:image><image:loc>https:\/\/cdn\.example\/b\.jpg<\/image:loc>/);
    assert.match(xml, /<loc>https:\/\/ada\.example\/about<\/loc>\n    <lastmod>2026-11-30<\/lastmod>/);
    assert.doesNotMatch(xml, /drafts/);
  });

  test('escapes URLs', () => {
    assert.match(sitemapXml({ ...site, pages: [{ url: '/a?b=1&c=2', title: 'A' }] }), /<loc>https:\/\/ada\.example\/a\?b=1&amp;c=2<\/loc>/);
  });
});

describe('JSON-LD', () => {
  const page = site.pages?.[2];
  assert.ok(page);
  const graph = pageGraph(site, page);
  const nodes = graph['@graph'];
  const byType = (type: string) => nodes.find((n) => n['@type'] === type) as Thing;

  test('one graph: the site, its owner, where they work, the page and its breadcrumbs', () => {
    assert.equal(graph['@context'], 'https://schema.org');
    assert.deepEqual(jsonLdTypes([graph], { nested: false }), ['WebSite', 'Person', 'Organization', 'WebPage', 'BreadcrumbList']);
  });

  test('joined by @id', () => {
    const id = ids(site);
    assert.equal(id.website, 'https://ada.example/#website');
    assert.equal(id.owner, 'https://ada.example/#person');
    assert.deepEqual(byType('WebSite').publisher, { '@id': id.owner });
    assert.deepEqual(byType('Person').worksFor, { '@id': 'https://engines.example/#organization' });
    assert.equal(byType('Organization')['@id'], 'https://engines.example/#organization');
    const webPage = byType('WebPage');
    assert.equal(webPage['@id'], 'https://ada.example/notes/engine#webpage');
    assert.deepEqual(webPage.isPartOf, { '@id': id.website });
    assert.deepEqual(webPage.breadcrumb, { '@id': 'https://ada.example/notes/engine#breadcrumb' });
    assert.equal(webPage.about, undefined); // (a note isn't about Ada; the home page is)
    // every reference points at a node in the graph
    const defined = new Set(nodes.map((n) => n['@id']));
    const refs = JSON.stringify(graph).match(/\{"@id":"[^"]+"\}/g) ?? [];
    for (const ref of refs) assert.ok(defined.has(JSON.parse(ref)['@id']), ref);
  });

  test('the same site and owner nodes on every page', () => {
    const other = pageGraph(site, { url: '/about', title: 'About' })['@graph'];
    assert.deepEqual(other.slice(0, 3), nodes.slice(0, 3));
  });

  test('a ProfilePage has the owner as its main entity', () => {
    const profile = pageGraph(site, { url: '/', title: 'Ada', type: 'ProfilePage' })['@graph'].find((n) => n['@type'] === 'ProfilePage');
    assert.deepEqual(profile?.mainEntity, { '@id': 'https://ada.example/#person' });
    assert.deepEqual(profile?.about, { '@id': 'https://ada.example/#person' });
  });

  test('an article gets a WebPage and the article, by the owner', () => {
    const post = pageGraph(site, { url: '/notes/g', title: 'Note G', type: 'BlogPosting', published: new Date('2026-01-02T03:04:05.678Z') })['@graph'];
    const article = post.find((n) => n['@type'] === 'BlogPosting');
    assert.equal(article?.headline, 'Note G');
    assert.equal(article?.datePublished, '2026-01-02T03:04:05Z');
    assert.deepEqual(article?.author, { '@id': 'https://ada.example/#person' });
    assert.deepEqual(article?.mainEntityOfPage, { '@id': 'https://ada.example/notes/g#webpage' });
  });

  test('an organization owns the site', () => {
    const org = { ...site, owner: { type: 'Organization' as const, name: 'Acme', logo: '/logo.png', sameAs: ['https://x.com/acme'] } };
    const nodes = pageGraph(org, { url: '/', title: 'Acme' })['@graph'];
    const acme = nodes.find((n) => n['@type'] === 'Organization');
    assert.equal(acme?.['@id'], 'https://ada.example/#organization');
    assert.equal(acme?.url, 'https://ada.example/');
    assert.equal(acme?.logo, 'https://ada.example/logo.png');
  });

  test('breadcrumbs from the URL, none on the home page, or none at all', () => {
    assert.deepEqual(breadcrumbsFor(site, { url: '/notes/engine', title: 'Engine' }), [
      { name: 'Ada Lovelace', url: 'https://ada.example/' },
      { name: 'Notes', url: 'https://ada.example/notes' },
      { name: 'Engine', url: 'https://ada.example/notes/engine' },
    ]);
    assert.deepEqual(breadcrumbsFor(site, { url: '/', title: 'Home' }), []);
    assert.ok(!pageGraph(site, page, { breadcrumbs: false })['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));
  });

  test('jsonLd can\'t close its own script tag', () => {
    assert.equal(jsonLd({ a: '</script><script>alert(1)</script>' }), '{"a":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"}');
  });
});

describe('URLs', () => {
  test('paths join the site\'s URL, even in a sub-folder', () => {
    assert.equal(absolute({ url: 'https://ada.example' }, '/about'), 'https://ada.example/about');
    assert.equal(absolute({ url: 'https://ada.example/docs' }, '/about'), 'https://ada.example/docs/about');
    assert.equal(absolute({ url: 'https://ada.example/docs/' }, 'about/'), 'https://ada.example/docs/about/');
    assert.equal(absolute({ url: 'https://ada.example' }, 'https://other.example/x'), 'https://other.example/x');
  });
});

describe('robots.txt', () => {
  test('writes one that lets everyone in and points at the sitemap', () => {
    const text = robotsTxt(site, { disallow: ['/api/'] });
    assert.match(text, /^User-agent: \*$/m);
    assert.match(text, /^User-agent: GPTBot$/m);
    assert.match(text, /^Disallow: \/api\/$/m);
    assert.match(text, /^Sitemap: https:\/\/ada\.example\/sitemap\.xml$/m);
    const robots = parseRobots(text);
    assert.ok(isAllowed(robots, 'ClaudeBot', '/'));
    assert.ok(!isAllowed(robots, 'ClaudeBot', '/api/x'));
  });

  test('a crawler follows its own group, else *', () => {
    const robots = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\n\nSitemap: https://x/s.xml');
    assert.ok(isAllowed(robots, 'GPTBot'));
    assert.ok(isAllowed(robots, 'claudebot'));
    assert.ok(!isAllowed(robots, 'PerplexityBot'));
    assert.deepEqual(robots.sitemaps, ['https://x/s.xml']);
  });

  test('the longest rule wins, Allow on a tie, with * and $', () => {
    const robots = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\nDisallow:\n');
    assert.ok(!isAllowed(robots, 'x', '/private/a'));
    assert.ok(isAllowed(robots, 'x', '/private/open/a'));
    assert.ok(!isAllowed(robots, 'x', '/files/a.pdf'));
    assert.ok(isAllowed(robots, 'x', '/files/a.pdf?x'));
    assert.ok(isAllowed(robots, 'x', '/'));
    assert.ok(isAllowed(parseRobots(''), 'GPTBot', '/'));
  });
});

const HTML = `<!doctype html>
<html lang="en">
<head>
  <title>Notes on the Engine | Ada Lovelace</title>
  <meta name="description" content="Note G &amp; more.">
  <link rel="canonical" href="https://ada.example/notes/engine">
  <meta property="og:image" content="/og.png">
  <meta property="article:modified_time" content="2026-11-02T00:00:00Z">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","@id":"#w"},{"@type":"WebPage","isPartOf":{"@id":"#w"},"author":{"@type":"Person"}}]}</script>
  <script type="application/ld+json">{ not json</script>
</head>
<body>
  <header><nav><a href="/">Home</a></nav></header>
  <main>
    <h1>Notes on the <em>Engine</em></h1>
    <p>The engine   weaves <a href="/algebra">algebraic patterns</a>,
      as the loom weaves <strong>flowers</strong>.</p>
    <img src="/img/loom.jpg" alt="A loom"><img src="/icon.svg" width="16">
    <h2>Note G</h2>
    <ul><li><p>First</p></li><li>Second &mdash; <code>B7</code></li></ul>
    <pre class="language-js"><code>const n = 1;
if (n &lt; 2) go();</code></pre>
    <script>alert(1)</script><svg><title>x</title></svg>
  </main>
  <footer>© Ada</footer>
</body>
</html>`;

describe('reading HTML', () => {
  const info = readHtml(HTML, 'https://ada.example/notes/engine');

  test('the head: title, description, canonical, language, image, date', () => {
    assert.equal(info.title, 'Notes on the Engine | Ada Lovelace');
    assert.equal(info.description, 'Note G & more.');
    assert.equal(info.canonical, 'https://ada.example/notes/engine');
    assert.equal(info.language, 'en');
    assert.equal(info.image, '/og.png');
    assert.equal(info.modified, '2026-11-02T00:00:00Z');
    assert.equal(info.noindex, false);
  });

  test('JSON-LD, including blocks that aren\'t valid', () => {
    assert.equal(info.jsonLd.length, 1);
    assert.equal(info.jsonLdErrors.length, 1);
    assert.deepEqual(jsonLdTypes(info.jsonLd), ['WebSite', 'WebPage', 'Person']);
    assert.deepEqual(jsonLdTypes(info.jsonLd, { nested: false }), ['WebSite', 'WebPage']);
  });

  test('headings and pictures from the main content', () => {
    assert.deepEqual(info.headings, [
      { level: 1, text: 'Notes on the Engine' },
      { level: 2, text: 'Note G' },
    ]);
    assert.deepEqual(info.images, [{ src: '/img/loom.jpg', alt: 'A loom' }]);
  });

  test('the main content as Markdown, without nav, scripts or SVGs', () => {
    assert.equal(
      info.markdown,
      [
        '# Notes on the Engine',
        '',
        'The engine weaves [algebraic patterns](https://ada.example/algebra), as the loom weaves flowers.',
        '',
        '## Note G',
        '',
        '- First',
        '- Second — `B7`',
        '',
        '```js',
        'const n = 1;',
        'if (n < 2) go();',
        '```',
      ].join('\n'),
    );
  });

  test('noindex', () => {
    assert.equal(readHtml('<html><head><meta name="robots" content="noindex, follow"></head></html>').noindex, true);
  });

  test('a page from HTML', () => {
    const page = pageFromHtml(HTML, 'https://ada.example/notes/engine/', { siteName: 'Ada Lovelace', siteUrl: 'https://ada.example' });
    assert.equal(page.url, 'https://ada.example/notes/engine'); // (its canonical)
    assert.equal(page.title, 'Notes on the Engine');
    assert.deepEqual(page.headings, ['Notes on the Engine', 'Note G']);
    assert.deepEqual(page.images, [{ url: 'https://ada.example/og.png' }, { url: 'https://ada.example/img/loom.jpg', alt: 'A loom' }]);
    assert.equal(page.modified, '2026-11-02T00:00:00Z');
  });

  test('a canonical to /index or /index.html means the folder\'s own page', () => {
    const page = pageFromHtml('<html><head><title>X</title><link rel="canonical" href="https://ada.example/index.html"></head></html>', 'https://ada.example/', { siteUrl: 'https://ada.example' });
    assert.equal(page.url, 'https://ada.example/');
    const blog = pageFromHtml('<html><head><title>X</title><link rel="canonical" href="/blog/index"></head></html>', 'https://ada.example/blog/', { siteUrl: 'https://ada.example' });
    assert.equal(blog.url, 'https://ada.example/blog/');
  });

  test('a canonical on another site is ignored', () => {
    const page = pageFromHtml('<html><head><title>X</title><link rel="canonical" href="https://elsewhere.example/x"></head></html>', 'https://ada.example/x', { siteUrl: 'https://ada.example' });
    assert.equal(page.url, 'https://ada.example/x');
  });

  test('markdown keeps line breaks in code and turns <br> into new lines', () => {
    assert.equal(toMarkdown('<p>a<br>b</p><pre>x\n  y</pre>'), 'a\nb\n\n```\nx\n  y\n```');
  });
});

describe('titles', () => {
  test('the site name comes off either end', () => {
    assert.equal(cleanTitle('About | Ada Lovelace', 'Ada Lovelace'), 'About');
    assert.equal(cleanTitle('Ada Lovelace — About', 'Ada Lovelace'), 'About');
    assert.equal(cleanTitle('Ada Lovelace', 'Ada Lovelace'), 'Ada Lovelace');
    assert.equal(cleanTitle('About-face', 'face'), 'About-face');
  });
});

describe('generate', () => {
  test('all three files', () => {
    assert.deepEqual(Object.keys(generate(site)), ['llms.txt', 'llms-full.txt', 'sitemap.xml']);
  });
});
