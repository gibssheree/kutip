import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { arrange, buildDir, pathMatches, pathOf, withJsonLd } from '../src/node.ts';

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
    assert.deepEqual(result.written, ['llms.txt', 'llms-full.txt', 'sitemap.xml']);
    assert.deepEqual(result.kept, ['robots.txt']);
    assert.equal(result.jsonLd, 6); // (every page found but the noindex one, the redirect and the 404)
    const home = await readFile(join(dir, 'index.html'), 'utf8');
    const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script><\/head>/.exec(home)?.[1] ?? '{}');
    assert.deepEqual(graph['@graph'].map((n: { '@type': string }) => n['@type']), ['WebSite', 'ProfilePage']);
    assert.doesNotMatch(await readFile(join(dir, 'hidden/index.html'), 'utf8'), /ld\+json/);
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
    const again = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', exclude: ['/drafts/**'] });
    assert.equal(again.jsonLd, 0);
    await rm(join(dir, 'robots.txt'));
    await writeFile(join(dir, 'llms.txt'), 'mine');
    const result = await buildDir(dir, { name: 'Ada', url: 'https://ada.example', llmsFull: false, keep: ['sitemap.xml'] });
    assert.deepEqual(result.written, ['robots.txt']);
    assert.deepEqual(result.kept, ['llms.txt', 'sitemap.xml']);
    assert.equal(await readFile(join(dir, 'llms.txt'), 'utf8'), 'mine');
    assert.match(await readFile(join(dir, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/ada\.example\/sitemap\.xml/);
  });
});
