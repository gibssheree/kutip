// @ts-check
// kutip.dev: the home page, the docs, the checker (/check, with its API at
// /api/check), privacy. Every page is built as static HTML; only /api/check
// runs on the server. The site uses Kutip on itself: its llms.txt,
// llms-full.txt, sitemap.xml, robots.txt and JSON-LD are Kutip's own output.
import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import kutip from 'kutip/astro';
import { gilbert, links, site } from './src/lib/site.mjs';

export default defineConfig({
  site: site.url,
  trailingSlash: 'never',
  build: { format: 'file' },
  adapter: node({ mode: 'standalone' }),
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
        'What it is: an open-source npm package (MIT) and a free website checker',
        'Install: npm install kutip',
        `Check a site: npx kutip check example.com, or ${site.url}/check`,
        'Writes: llms.txt, llms-full.txt, sitemap.xml, robots.txt and schema.org JSON-LD',
        'Works with: Astro (an integration), any static site (kutip/node) and any JavaScript runtime (the core)',
        'Dependencies: none',
        'Made by: Gilbert Sambow, in Bali, with Claude',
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
      questions: [
        {
          question: 'What is Kutip?',
          answer: 'An open-source tool that makes a website easy for AI answer engines (ChatGPT, Claude, Perplexity) and search engines to read and cite. It writes llms.txt, llms-full.txt and sitemap.xml from the built pages, puts schema.org JSON-LD on every page, and checks a live site for what it is missing.',
        },
        {
          question: 'How do I check my site?',
          answer: `Open ${site.url}/check and type your address, or run npx kutip check your-site.com in a terminal. It looks at the page basics, JSON-LD, llms.txt, the sitemap and robots.txt, and lists what to fix.`,
        },
        {
          question: 'Does Kutip work without Astro?',
          answer: 'Yes. buildDir() from kutip/node works on the build folder of any static site (Next.js static export, Eleventy, Hugo, Vite), and the core functions (llmsTxt, sitemapXml, pageGraph) run in any JavaScript runtime.',
        },
        { question: 'Is Kutip free?', answer: 'Yes. It is open source under the MIT licence, and the checker on kutip.dev is free.' },
        { question: 'What does the name mean?', answer: 'Kutip is Indonesian for "to quote" or "to cite". It was made in Bali.' },
      ],
      groups: { '/docs': 'Docs' },
      optional: ['/privacy'],
    }),
  ],
});
