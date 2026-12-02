import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { answeredQuestions } from '../src/html.ts';
import { llmsTxt, pageFromHtml, pageGraph, readHtml, type Page, type SiteConfig, type Thing } from '../src/index.ts';
import { arrange, buildDir, hints } from '../src/node.ts';

const site: SiteConfig = {
  name: 'Linha',
  url: 'https://linha.example',
  owner: {
    type: 'Person',
    name: 'Mara Okafor',
    sameAs: ['https://github.com/mara'],
    worksFor: {
      type: 'Organization',
      kind: 'LocalBusiness',
      name: 'Linha Studio',
      legalName: 'Linha Studio Lda.',
      url: 'https://linha.example',
      foundingDate: '2019',
      founder: ['Mara Okafor', 'João Silva'],
      address: { street: 'Rua da Rosa 12', locality: 'Lisbon', postalCode: '1200-385', country: 'PT' },
      areaServed: ['Portugal', 'Spain'],
      telephone: '+351 21 000 0000',
      knowsAbout: ['furniture', 'ash wood'],
    },
  },
};

const node = (graph: { '@graph': Thing[] }, type: string) => graph['@graph'].find((n) => [n['@type']].flat().includes(type));

const FAQ = `<main>
  <h1>Questions</h1>
  <details><summary>Do you ship to Spain?</summary><p>Yes, in two weeks.</p></details>
  <details><summary>Materials</summary><p>Ash and oak.</p></details>
  <h2>How long does a chair last?</h2><p>Decades, with care.</p>
  <h3>Can I visit the studio?</h3><ul><li>Yes, on Fridays.</li></ul>
  <h2>Our story</h2><p>Since 2019.</p>
  <h2>Do you ship to Spain?</h2><p>Said already.</p>
  <h2>Why ash?</h2><p>${'word '.repeat(400)}</p>
</main>`;

describe('questions a page answers', () => {
  test('a <details> or a heading that asks, with the short answer under it, in order, once', () => {
    assert.deepEqual(answeredQuestions(FAQ), [
      { question: 'Do you ship to Spain?', answer: 'Yes, in two weeks.' },
      { question: 'How long does a chair last?', answer: 'Decades, with care.' },
      { question: 'Can I visit the studio?', answer: 'Yes, on Fridays.' },
    ]);
  });

  test('readHtml finds them in the main content, and the og:type', () => {
    const info = readHtml(`<html><head><meta property="og:type" content="Article"></head><body><nav><h2>Why?</h2><p>Menu.</p></nav>${FAQ}</body></html>`);
    assert.equal(info.questions.length, 3);
    assert.equal(info.ogType, 'article');
  });
});

describe('what kind of page it is, from its HTML', () => {
  const html = (head: string, body = '<p>Hi.</p>') => `<html><head><title>A page</title>${head}</head><body><main><h1>A page</h1>${body}</main></body></html>`;
  const published = '<meta property="article:published_time" content="2026-10-01">';

  test('a page with a publish date is an article, a BlogPosting in a blog\'s folder', () => {
    assert.equal(pageFromHtml(html(published), 'https://linha.example/blog/why-ash/').type, 'BlogPosting');
    assert.equal(pageFromHtml(html('<meta property="og:type" content="article">'), 'https://linha.example/press/award').type, 'Article');
    assert.equal(pageFromHtml(html(published), 'https://linha.example/').type, undefined);
    assert.equal(pageFromHtml(html(''), 'https://linha.example/blog/').type, undefined);
  });

  test('two or more questions answered make it a FAQ; one is just a heading', () => {
    assert.equal(pageFromHtml(html('', FAQ), 'https://linha.example/faq').questions?.length, 3);
    assert.equal(pageFromHtml(html('', '<h2>Why ash?</h2><p>It bends.</p>'), 'https://linha.example/x').questions, undefined);
  });
});

describe('JSON-LD for what a page holds', () => {
  const questions = [{ question: 'Do you ship?', answer: 'Yes.' }, { question: 'Where are you?', answer: 'Lisbon.' }];

  test('a page that answers questions is a FAQPage, with each question and its answer', () => {
    const page = node(pageGraph(site, { url: '/faq', title: 'FAQ', questions }), 'FAQPage') as Thing;
    assert.equal(page['@type'], 'FAQPage');
    assert.deepEqual(page.mainEntity, [
      { '@type': 'Question', name: 'Do you ship?', acceptedAnswer: { '@type': 'Answer', text: 'Yes.' } },
      { '@type': 'Question', name: 'Where are you?', acceptedAnswer: { '@type': 'Answer', text: 'Lisbon.' } },
    ]);
    assert.deepEqual(node(pageGraph(site, { url: '/about', title: 'About', type: 'AboutPage', questions }), 'AboutPage')?.['@type'], ['AboutPage', 'FAQPage']);
  });

  test('a profile keeps its owner as the main entity, and holds the questions as parts', () => {
    const page = node(pageGraph(site, { url: '/', title: 'Mara', type: 'ProfilePage', questions }), 'ProfilePage') as Thing;
    assert.equal(page['@type'], 'ProfilePage');
    assert.deepEqual(page.mainEntity, { '@id': 'https://linha.example/#person' });
    assert.equal((page.hasPart as unknown[]).length, 2);
  });

  test('an article has no FAQ, and says its section and length', () => {
    const graph = pageGraph(site, { url: '/blog/why-ash', title: 'Why ash', type: 'BlogPosting', section: 'Blog', content: '# Why ash\n\nAsh bends without breaking.\n\n```\nnot counted here\n```', questions });
    assert.equal(node(graph, 'FAQPage'), undefined);
    const article = node(graph, 'BlogPosting') as Thing;
    assert.equal(article.articleSection, 'Blog');
    assert.equal(article.wordCount, 6);
  });

  test('a page that lists others has them as an ItemList', () => {
    const page = node(pageGraph(site, { url: '/blog/', title: 'Blog', type: 'CollectionPage', items: [{ url: '/blog/b', title: 'B' }, { url: '/blog/a', title: 'A' }] }), 'CollectionPage') as Thing;
    assert.deepEqual(page.mainEntity, {
      '@type': 'ItemList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, url: 'https://linha.example/blog/b', name: 'B' },
        { '@type': 'ListItem', position: 2, url: 'https://linha.example/blog/a', name: 'A' },
      ],
    });
  });
});

describe('who is behind it', () => {
  test('an organization\'s kind, founding, founders (the owner by @id), address and reach', () => {
    const org = pageGraph(site, { url: '/', title: 'Linha' })['@graph'].find((n) => n['@id'] === 'https://linha.example/#organization') as Thing;
    assert.equal(org['@type'], 'LocalBusiness');
    assert.equal(org.legalName, 'Linha Studio Lda.');
    assert.equal(org.foundingDate, '2019');
    assert.deepEqual(org.founder, [{ '@id': 'https://linha.example/#person' }, { '@type': 'Person', name: 'João Silva' }]);
    assert.deepEqual(org.address, { '@type': 'PostalAddress', streetAddress: 'Rua da Rosa 12', addressLocality: 'Lisbon', postalCode: '1200-385', addressCountry: 'PT' });
    assert.deepEqual(org.areaServed, ['Portugal', 'Spain']);
    assert.equal(org.telephone, '+351 21 000 0000');
    assert.deepEqual(org.knowsAbout, ['furniture', 'ash wood']);
  });

  test('the same facts open llms.txt, for an organization that owns the site', () => {
    const owner = site.owner?.type === 'Person' ? site.owner.worksFor : undefined;
    const text = llmsTxt({ ...site, owner });
    assert.match(text, /^- Organization: Linha Studio\n- Legal name: Linha Studio Lda\.\n- Founded: 2019\n- Founded by: Mara Okafor, João Silva\n- Based in: Lisbon, PT\n- Serves: Portugal, Spain\n- Works on: furniture, ash wood\n- Phone: \+351 21 000 0000$/m);
  });

  test('hints for what would help engines know who it is', () => {
    assert.equal(hints({}).length, 2);
    assert.match(hints({ description: 'x', owner: { type: 'Person', name: 'Mara' } })[0] ?? '', /^Add owner\.sameAs/);
    assert.match(hints({ description: 'x', owner: { type: 'Person', name: 'Mara', sameAs: ['https://github.com/mara'] } })[0] ?? '', /Wikidata or Wikipedia/);
    assert.deepEqual(hints({ description: 'x', owner: { type: 'Person', name: 'Mara', sameAs: ['https://www.wikidata.org/wiki/Q1'] } }), []);
  });
});

describe('a folder\'s page that lists its pages', () => {
  const page = (path: string, extra: Partial<Page> = {}): Page => ({ url: `https://linha.example${path}`, title: path, ...extra });

  test('is a CollectionPage, its pages newest first', () => {
    const pages = arrange(
      [page('/'), page('/blog/'), page('/blog/old/', { published: '2026-01-01' }), page('/blog/new/', { published: '2026-11-01' }), page('/blog/2026/deep/'), page('/work/'), page('/work/one/'), page('/notes/', { type: 'Article' }), page('/notes/a/'), page('/notes/b/')],
      { name: 'Linha', url: 'https://linha.example' },
    );
    const blog = pages.find((p) => p.url.endsWith('/blog/'));
    assert.equal(blog?.type, 'CollectionPage');
    assert.deepEqual(blog?.items?.map((i) => i.url), ['https://linha.example/blog/new/', 'https://linha.example/blog/old/']);
    assert.equal(pages.find((p) => p.url.endsWith('/work/'))?.type, undefined); // (one page isn't a list)
    assert.equal(pages.find((p) => p.url.endsWith('/notes/'))?.type, 'Article'); // (a type you set stays)
    assert.equal(pages[0]?.type, undefined); // (nor is the home page)
  });
});

describe('buildDir: FAQs and listings', () => {
  let dir: string;
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  };
  const html = (title: string, body: string, head = '') => `<!doctype html><html lang="en"><head><title>${title}</title>${head}</head><body><main><h1>${title}</h1>${body}</main></body></html>`;
  const graphOf = async (path: string) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(await readFile(join(dir, path), 'utf8'))?.[1] ?? '{}') as { '@graph': Thing[] };

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kutip-entity-'));
    await write('index.html', html('Linha', '<p>Chairs from Lisbon.</p><h2>Questions</h2><p><strong>Do you ship to Spain?</strong> Yes, in two weeks.</p>'));
    await write('faq/index.html', html('FAQ', FAQ));
    await write('blog/index.html', html('Blog', '<p>Notes.</p>'));
    await write('blog/a/index.html', html('A', '<p>One.</p>', '<meta property="article:published_time" content="2026-10-01">'));
    await write('blog/b/index.html', html('B', '<p>Two.</p>', '<meta property="article:published_time" content="2026-11-01">'));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('a FAQ found on the page, the config\'s questions the home page shows, the blog as a list of its posts', async () => {
    const result = await buildDir(dir, {
      name: 'Linha',
      url: 'https://linha.example',
      description: 'Chairs.',
      questions: [
        { question: 'Do you ship to Spain?', answer: 'Yes, in two weeks.' },
        { question: 'Is it on the page?', answer: 'No, so it stays out of the markup.' },
      ],
    });
    assert.equal(result.jsonLd, 5);
    assert.match(result.hints[0] ?? '', /Say who is behind the site/);

    const home = node(await graphOf('index.html'), 'FAQPage') as Thing;
    assert.deepEqual((home.mainEntity as Thing[]).map((q) => q.name), ['Do you ship to Spain?']);
    assert.equal((node(await graphOf('faq/index.html'), 'FAQPage')?.mainEntity as unknown[]).length, 3);

    const blog = await graphOf('blog/index.html');
    assert.deepEqual((node(blog, 'CollectionPage')?.mainEntity as { itemListElement: { name: string }[] }).itemListElement.map((i) => i.name), ['B', 'A']);
    const post = await graphOf('blog/a/index.html');
    assert.equal(node(post, 'BlogPosting')?.headline, 'A');
  });
});
