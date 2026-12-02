import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { indexNowKey } from '../src/indexnow.ts';
import { arrange, buildDir, fileLabel, pathMatches, pathOf, stampedBody, withJsonLd, withStamp } from '../src/node.ts';

const html = (title: string, body = '', head = '') =>
  `<!doctype html><html lang="en"><head><title>${title} | Ada</title><meta name="description" content="${title} page.">${head}</head><body><main><h1>${title}</h1>${body}</main></body></html>`;

describe('paths', () => {
  test('a built file\'s address', () => {
    assert.equal(pathOf('index.html'), '');
    assert.equal(pathOf('about/index.html'), 'about/');
    assert.equal(pathOf('about.html'), 'about');
    assert.equal(pathOf('about/index.html', 'never'), 'about');
    assert.equal(pathOf('about.html', 'always'), 'about/');
  });

  test('* is one folder level, ** is any', () => {
    assert.ok(pathMatches('/drafts/**', '/drafts/a/b/'));
    assert.ok(pathMatches('/tags/*', '/tags/x/'));
    assert.ok(!pathMatches('/tags/*', '/tags/x/y'));
    assert.ok(pathMatches('/about', '/about/'));
    assert.ok(!pathMatches('/about', '/about-us'));
  });
});

describe('withJsonLd', () => {
  test('goes before </head>, or before <body> when </head> is left out', () => {
    assert.equal(withJsonLd('<html><head><title>A</title></head><body></body></html>', { a: 1 }), '<html><head><title>A</title><script type="application/ld+json">{"a":1}</script></head><body></body></html>');
    assert.equal(withJsonLd('<html><title>A</title><body>x</body></html>', { a: 1 }), '<html><title>A</title><script type="application/ld+json">{"a":1}</script><body>x</body></html>');
  });
  test('leaves a page that has JSON-LD alone', () => {
    assert.equal(withJsonLd('<html><head><script type="application/ld+json">{}</script></head></html>', { a: 1 }), undefined);
  });
});

describe('the stamp on the files kutip writes', () => {
  test('a last line with a hash of the rest: a comment in each kind of file', () => {
    const llms = withStamp('llms.txt', '# Ada\n');
    assert.match(llms, /^# Ada\n\n<!-- Written by kutip build \([0-9a-f]{12}\) -->\n$/);
    assert.match(withStamp('robots.txt', 'User-agent: *\n'), /^User-agent: \*\n\n# Written by kutip build \([0-9a-f]{12}\)\n$/);
    assert.equal(stampedBody(llms), '# Ada\n');
    assert.equal(stampedBody(withStamp('sitemap.xml', '<urlset/>')), '<urlset/>\n');
  });

  test('a file without one, or changed since, is yours', () => {
    assert.equal(stampedBody('# Ada\n'), undefined);
    assert.equal(stampedBody(withStamp('llms.txt', '# Ada\n').replace('Ada', 'Bea')), undefined);
    assert.equal(stampedBody('# Ada\n\n<!-- Written by kutip build (000000000000) -->\n'), undefined);
  });
});

describe('arrange', () => {
  test('a picture on most pages (the share image) is listed once, on the first page', () => {
    const og = 'https://ada.example/og.png';
    const pages = arrange(
      [
        { url: 'https://ada.example/b', title: 'B', images: [og, 'https://ada.example/b.jpg'] },
        { url: 'https://ada.example/', title: 'Home', images: [og] },
        { url: 'https://ada.example/c', title: 'C', images: [{ url: og }] },
        { url: 'https://ada.example/d', title: 'D' },
      ],
      { name: 'Ada', url: 'https://ada.example' },
    );
    assert.deepEqual(pages.map((p) => [p.url, p.images]), [
      ['https://ada.example/', [og]],
      ['https://ada.example/b', ['https://ada.example/b.jpg']],
      ['https://ada.example/c', undefined],
      ['https://ada.example/d', undefined],
    ]);
  });
});

describe('buildDir', () => {
  let dir: string;
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  };

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kutip-'));
    await write('index.html', html('Ada', '<p>Hello.</p><img src="/me.jpg" alt="Me">'));
    await write('about/index.html', html('About', '<p>Who I am.</p>'));
    await write('blog/index.html', html('Blog'));
    await write('blog/first-post/index.html', html('First post', '<p>Words.</p>', '<meta property="article:modified_time" content="2026-10-01">').replace('First post | Ada', 'First post · Notes | Ada'));
    await write('blog/second/index.html', html('Second · Notes'));
    await write('blog/third/index.html', html('Third · Notes'));
    await write('drafts/secret/index.html', html('Secret'));
    await write('hidden/index.html', html('Hidden', '', '<meta name="robots" content="noindex">'));
    await write('old/index.html', '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=/about"></head></html>');
    await write('404.html', html('Not found'));
    await write('google1234.html', 'google-site-verification: google1234.html');
    await write('robots.txt', 'User-agent: *\nAllow: /\n');
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('reads the pages and writes the files next to them', async () => {
    const result = await buildDir(dir, {
      name: 'Ada',
      url: 'https://ada.example',
      description: 'A mathematician.',
      exclude: ['/drafts/**'],
      pages: [{ url: '/', type: 'ProfilePage' }, { url: '/about', description: 'All about Ada.' }, { url: 'https://elsewhere.example/talk', title: 'A talk', section: 'Elsewhere' }],
    });
    const key = await indexNowKey('https://ada.example');
    assert.deepEqual(result.written, ['llms.txt', 'llms-full.txt', 'sitemap.xml', `${key}.txt`]); // (no feed: no page says when it was published)
    assert.deepEqual(result.kept, ['robots.txt']);
    assert.equal(result.jsonLd, 6); // (every page found but the noindex one, the redirect and the 404)
    assert.equal(result.markdown, 6);
    assert.equal(result.indexnowKey, key);
    assert.equal(fileLabel(result, `${key}.txt`), `IndexNow key (${key}.txt)`);
    assert.equal(await readFile(join(dir, `${key}.txt`), 'utf8'), key);
    const home = await readFile(join(dir, 'index.html'), 'utf8');
    const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script><\/head>/.exec(home)?.[1] ?? '{}');
    assert.deepEqual(graph['@graph'].map((n: { '@type': string }) => n['@type']), ['WebSite', 'ProfilePage']);
    assert.doesNotMatch(await readFile(join(dir, 'hidden/index.html'), 'utf8'), /ld\+json|text\/markdown/);

    // a Markdown copy of each page, next to it, linked from the page with llms.txt
    assert.equal(await readFile(join(dir, 'about/index.html.md'), 'utf8'), '# About\n\n> All about Ada.\n\nURL: https://ada.example/about/\n\nWho I am.\n');
    assert.match(await readFile(join(dir, 'index.html.md'), 'utf8'), /^# Ada\n\n> Ada page\.\n\nURL: https:\/\/ada\.example\/\n\nHello\./);
    await assert.rejects(readFile(join(dir, 'hidden/index.html.md'), 'utf8'));
    const about = await readFile(join(dir, 'about/index.html'), 'utf8');
    assert.match(about, /<link rel="alternate" type="text\/markdown" href="https:\/\/ada\.example\/about\/index\.html\.md" title="This page in Markdown"><link rel="alternate" type="text\/markdown" href="https:\/\/ada\.example\/llms\.txt" title="Ada, for AI assistants"><script type="application\/ld\+json">/);
    assert.deepEqual(
      result.pages.map((p) => [p.url, p.title, p.section ?? '', p.noindex ?? false]),
      [
        ['https://ada.example/', 'Ada', '', false],
        ['https://ada.example/about/', 'About', '', false],
        ['https://ada.example/blog/', 'Blog', 'Blog', false],
        ['https://ada.example/blog/first-post/', 'First post', 'Blog', false], // (" · Notes" is on three titles: it comes off)
        ['https://ada.example/blog/second/', 'Second', 'Blog', false],
        ['https://ada.example/blog/third/', 'Third', 'Blog', false],
        ['https://ada.example/hidden/', 'Hidden', '', true],
        ['https://elsewhere.example/talk', 'A talk', 'Elsewhere', false],
      ],
    );

    const llms = await readFile(join(dir, 'llms.txt'), 'utf8');
    assert.match(llms, /^# Ada\n\n> A mathematician\.\n/);
    assert.match(llms, /## Pages\n\n- \[Ada\]\(https:\/\/ada\.example\/\): Ada page\.\n- \[About\]\(https:\/\/ada\.example\/about\/\): All about Ada\./);
    assert.match(llms, /## Blog\n\n- \[Blog\]\(https:\/\/ada\.example\/blog\/\): Blog page\.\n- \[First post\]/);
    assert.match(llms, /## Elsewhere\n\n- \[A talk\]\(https:\/\/elsewhere\.example\/talk\)/);
    assert.doesNotMatch(llms, /Hidden|Secret|Not found/);

    const full = await readFile(join(dir, 'llms-full.txt'), 'utf8');
    assert.match(full, /## First post\n\nURL: https:\/\/ada\.example\/blog\/first-post\/\n\nFirst post page\.\n\nWords\./);

    const sitemap = await readFile(join(dir, 'sitemap.xml'), 'utf8');
    assert.equal(sitemap.match(/<url>/g)?.length, 6); // (not the hidden page, nor the talk on another site)
    assert.doesNotMatch(sitemap, /elsewhere/);
    assert.match(sitemap, /<loc>https:\/\/ada\.example\/<\/loc>\n    <image:image><image:loc>https:\/\/ada\.example\/me\.jpg<\/image:loc>/);
    assert.match(sitemap, /first-post\/<\/loc>\n    <lastmod>2026-10-01<\/lastmod>/);
  });

  test('writes robots.txt when there is none, and leaves your own files alone', async () => {
    // (and doesn't add JSON-LD twice)
    // (and doesn't add JSON-LD or links twice, but does write its own Markdown copies again)
    const again = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', exclude: ['/drafts/**'] });
    assert.equal(again.jsonLd, 0);
    assert.equal(again.markdown, 6);
    assert.equal((await readFile(join(dir, 'about/index.html'), 'utf8')).match(/text\/markdown/g)?.length, 2);
    await rm(join(dir, 'robots.txt'));
    await writeFile(join(dir, 'llms.txt'), 'mine');
    const result = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', llmsFull: false, keep: ['sitemap.xml'], indexnow: false, robots: { signals: { aiTrain: false } } });
    assert.deepEqual(result.written, ['robots.txt']);
    assert.deepEqual(result.kept, ['llms.txt', 'sitemap.xml']);
    assert.equal(result.indexnowKey, undefined);
    assert.equal(await readFile(join(dir, 'llms.txt'), 'utf8'), 'mine');
    const robots = await readFile(join(dir, 'robots.txt'), 'utf8');
    assert.match(robots, /Sitemap: https:\/\/ada\.example\/sitemap\.xml/);
    assert.match(robots, /^User-agent: CCBot\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: \/$/m);
  });
});

describe('buildDir: a feed, your own key and your own Markdown', () => {
  let dir: string;
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  };
  const published = (date: string) => `<meta property="article:published_time" content="${date}">`;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kutip-feed-'));
    await write('index.html', html('Ada'));
    await write('notes/older/index.html', html('Older', '<p>Words.</p>', published('2026-10-01')));
    await write('notes/newer/index.html', html('Newer', '<p>More words.</p>', published('2026-11-01T09:30:00Z')));
    await write('notes/older/index.html.md', 'My own notes.\n');
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('an Atom feed of the dated pages, listed in robots.txt and linked from every page', async () => {
    const result = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', description: 'A mathematician.', indexnow: 'my-own-key-123' });
    assert.deepEqual(result.written, ['llms.txt', 'llms-full.txt', 'sitemap.xml', 'robots.txt', 'feed.xml', 'my-own-key-123.txt']);
    assert.equal(await readFile(join(dir, 'my-own-key-123.txt'), 'utf8'), 'my-own-key-123');
    const feed = await readFile(join(dir, 'feed.xml'), 'utf8');
    assert.match(feed, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom" xml:lang="en">/);
    assert.match(feed, /<link rel="self" type="application\/atom\+xml" href="https:\/\/ada\.example\/feed\.xml"\/>/);
    assert.match(feed, /<updated>2026-11-01T09:30:00Z<\/updated>/);
    assert.ok(feed.indexOf('<title>Newer</title>') < feed.indexOf('<title>Older</title>'), 'newest first');
    assert.match(feed, /<published>2026-10-01T00:00:00Z<\/published>/);
    assert.doesNotMatch(feed, /<title>Ada<\/title>\n    /); // (the home page has no date: not an entry)
    assert.match(await readFile(join(dir, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/ada\.example\/sitemap\.xml\nSitemap: https:\/\/ada\.example\/feed\.xml\n\n# Written by kutip build \([0-9a-f]{12}\)\n$/);
    assert.match(await readFile(join(dir, 'index.html'), 'utf8'), /<link rel="alternate" type="application\/atom\+xml" href="https:\/\/ada\.example\/feed\.xml" title="Ada">/);
    // (your own Markdown file is kept, and the page still links to it)
    assert.equal(result.markdown, 2);
    assert.equal(await readFile(join(dir, 'notes/older/index.html.md'), 'utf8'), 'My own notes.\n');
    assert.match(await readFile(join(dir, 'notes/older/index.html'), 'utf8'), /href="https:\/\/ada\.example\/notes\/older\/index\.html\.md"/);
  });

  test('a folder that keeps last build\'s files gets them written again, unless you changed them', async () => {
    // (the first test's build is still in the folder, as it would be in Hugo's public/)
    await writeFile(join(dir, 'llms-full.txt'), `${await readFile(join(dir, 'llms-full.txt'), 'utf8')}My own line.\n`);
    const result = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', description: 'A mathematician and writer.', indexnow: 'my-own-key-123' });
    assert.deepEqual(result.written, ['llms.txt', 'sitemap.xml', 'robots.txt', 'feed.xml', 'my-own-key-123.txt']);
    assert.deepEqual(result.kept, ['llms-full.txt']);
    assert.match(await readFile(join(dir, 'llms.txt'), 'utf8'), /^# Ada\n\n> A mathematician and writer\.\n/);
    assert.match(await readFile(join(dir, 'feed.xml'), 'utf8'), /<subtitle>A mathematician and writer\.<\/subtitle>/);
    assert.match(await readFile(join(dir, 'llms-full.txt'), 'utf8'), /My own line\.\n$/);
  });

  test('no feed when the site has one of its own, and a bad key is refused', async () => {
    const own = await mkdtemp(join(tmpdir(), 'kutip-own-feed-'));
    try {
      await writeFile(join(own, 'index.html'), html('Ada', '', `${published('2026-10-01')}<link rel="alternate" type="application/rss+xml" href="/rss.xml">`));
      const result = await buildDir(own, { name: 'Ada', url: 'https://ada.example' });
      assert.ok(!result.written.includes('feed.xml'));
      await assert.rejects(buildDir(own, { name: 'Ada', url: 'https://ada.example', indexnow: 'no spaces' }), /isn't an IndexNow key/);
    } finally {
      await rm(own, { recursive: true, force: true });
    }
  });
});
