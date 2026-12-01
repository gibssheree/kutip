// @ts-check
// kutip.dev: the home page, the docs, the checker (/check, with its API at
// /api/check), privacy. Every page is built as static HTML; only /api/check
// runs on the server. The site uses Kutip on itself: its llms.txt,
// llms-full.txt, sitemap.xml, robots.txt and JSON-LD are Kutip's own output.
import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import kutip from 'kutip/astro';
import { faq } from './src/lib/faq.mjs';
import { gilbert, links, site } from './src/lib/site.mjs';

export default defineConfig({
  site: site.url,
  trailingSlash: 'never',
  build: { format: 'file' },
  adapter: node({ mode: 'standalone' }),
  // (every script in its own file, never inlined, so the Content-Security-Policy can say script-src 'self')
  vite: { build: { assetsInlineLimit: 0 } },
  markdown: {
    shikiConfig: { themes: { light: 'github-light', dark: 'github-dark-dimmed' } },
  },
  integrations: [
    kutip({
      name: 'Kutip',
      description: site.description,
      image: '/og.png',
      owner: gilbert,
      facts: [
        'Kind: an open-source npm package (MIT) and a free website checker',
        'Install: npm install kutip',
        `Check a site: npx kutip check example.com, or ${site.url}/check`,
        'Writes: llms.txt, llms-full.txt, sitemap.xml, robots.txt and schema.org JSON-LD',
        'Works with: any static site (kutip build, after your build), Astro (an integration) and any JavaScript runtime (the core)',
        'What it is: GEO (generative engine optimization, also AEO or AIO), the technical part: access, discovery, reading and trust',
        'Dependencies: none',
        'Made by: Gilbert Sambow, with Claude',
        'The name: Kutip is Indonesian for "to quote" or "to cite"',
      ],
      sections: [
        {
          title: 'Links',
          links: [
            { title: 'Kutip on npm', url: links.npm, description: 'The package.' },
            { title: 'Kutip on GitHub', url: links.github, description: 'The source code and issues.' },
            { title: 'Gilbert Sambow', url: gilbert.url, description: 'Who made it.' },
          ],
        },
      ],
      questions: faq.map(({ question, answer }) => ({ question, answer })),
      groups: { '/docs': 'Docs' },
      optional: ['/privacy'],
    }),
  ],
});
