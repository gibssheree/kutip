// A made-up site, run through Kutip at build time, so the home page shows
// Kutip's real output rather than a mock-up.
import { jsonLd, llmsTxt, pageGraph, robotsTxt, sitemapXml, type SiteConfig } from 'kutip';

const sample: SiteConfig = {
  name: 'Mara Okafor',
  url: 'https://mara.example',
  description: 'Mara Okafor is a product designer in Lisbon who designs furniture and the tools to sell it.',
  owner: {
    type: 'Person',
    name: 'Mara Okafor',
    jobTitle: 'Product designer',
    address: { locality: 'Lisbon', country: 'Portugal' },
    worksFor: { type: 'Organization', name: 'Okafor Studio', url: 'https://studio.mara.example' },
    sameAs: ['https://github.com/mara-example'],
  },
  pages: [
    { url: '/', title: 'Mara Okafor', description: 'Who she is and what she makes.', type: 'ProfilePage', images: ['/images/workshop.jpg'] },
    { url: '/projects', title: 'Projects', description: 'Furniture and software she has designed.', images: ['/images/linha-chair.jpg'] },
    { url: '/blog/why-ash', title: 'Why ash', description: 'Why the Linha chair is made of ash, not oak.', section: 'Blog', type: 'BlogPosting', published: '2026-09-14', modified: '2026-09-14' },
  ],
  questions: [{ question: 'Who is Mara Okafor?', answer: 'A product designer in Lisbon. She designs furniture and runs Okafor Studio.' }],
};

const post = sample.pages?.[2];
if (!post) throw new Error('sample post missing');

export const samples = {
  llms: llmsTxt(sample).trim(),
  sitemap: sitemapXml(sample).trim(),
  jsonLd: JSON.stringify(JSON.parse(jsonLd(pageGraph(sample, post))), null, 2),
  robots: robotsTxt(sample).trim(),
};
