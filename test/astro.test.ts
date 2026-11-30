import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ComponentConfig } from '../src/astro/index.ts';
import { kutipPage, relativePath } from '../src/astro/page.ts';

const config: ComponentConfig = {
  site: { name: 'Ada', url: 'https://ada.example/', description: 'A mathematician.', owner: { type: 'Person', name: 'Ada' }, image: '/og.png' },
  pages: [{ url: '/', type: 'ProfilePage' }, { url: '/about/', title: 'About Ada', description: 'Who she is.' }],
  base: '/',
  trailingSlash: 'ignore',
  format: 'directory',
};

describe('<Kutip /> page URLs', () => {
  test('follow the site\'s trailing-slash rules, like the files do', () => {
    assert.equal(relativePath(config, '/'), '');
    assert.equal(relativePath(config, '/about'), 'about/');
    assert.equal(relativePath({ ...config, format: 'file' }, '/index.html'), '');
    assert.equal(relativePath({ ...config, format: 'file' }, '/index'), '');
    assert.equal(relativePath({ ...config, format: 'file' }, '/about/'), 'about');
    assert.equal(relativePath({ ...config, trailingSlash: 'never' }, '/about/'), 'about');
    assert.equal(relativePath({ ...config, trailingSlash: 'always', format: 'file' }, '/about'), 'about/');
    assert.equal(relativePath({ ...config, base: '/docs' }, '/docs/about'), 'about/');
    assert.equal(relativePath({ ...config, base: '/docs/' }, '/docs'), '');
  });
});

describe('<Kutip /> graph', () => {
  test('the home page: its type from the config, the site\'s image', () => {
    const { url, graph } = kutipPage(config, '/');
    assert.equal(url, 'https://ada.example/');
    const page = graph['@graph'].find((n) => n['@type'] === 'ProfilePage');
    assert.equal(page?.name, 'Ada');
    assert.equal(page?.description, 'A mathematician.');
    assert.equal(page?.primaryImageOfPage, 'https://ada.example/og.png');
    assert.deepEqual(page?.mainEntity, { '@id': 'https://ada.example/#person' });
  });

  test('another page: config first, then props win', () => {
    const fromConfig = kutipPage(config, '/about').graph['@graph'].find((n) => n['@type'] === 'WebPage');
    assert.equal(fromConfig?.['@id'], 'https://ada.example/about/#webpage');
    assert.equal(fromConfig?.name, 'About Ada');
    const fromProps = kutipPage(config, '/about', { title: 'About', type: 'AboutPage', image: '/ada.jpg' }).graph['@graph'].find((n) => n['@type'] === 'AboutPage');
    assert.equal(fromProps?.name, 'About');
    assert.equal(fromProps?.description, 'Who she is.');
    assert.equal(fromProps?.primaryImageOfPage, 'https://ada.example/ada.jpg');
  });
});
