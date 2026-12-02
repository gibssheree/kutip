// @ts-check
import { defineConfig } from 'astro/config';
import kutip from '@gilbeartss/kutip/astro';

export default defineConfig({
  // kutip needs your address to write full URLs
  site: 'https://mara.example',
  integrations: [
    kutip({
      name: 'Mara Okafor',
      description: 'Mara Okafor is a product designer in Lisbon who designs furniture and the tools to sell it.',
      image: '/images/workshop.svg',
      owner: {
        type: 'Person',
        name: 'Mara Okafor',
        jobTitle: 'Product designer',
        image: '/images/workshop.svg',
        email: 'hello@mara.example',
        address: { locality: 'Lisbon', country: 'Portugal' },
        worksFor: { type: 'Organization', name: 'Okafor Studio', url: 'https://studio.mara.example' },
        knowsAbout: ['Furniture design', 'Product design', 'E-commerce'],
        sameAs: ['https://github.com/mara-example', 'https://www.linkedin.com/in/mara-example'],
      },
      // pages are read from the build; this changes or adds a few
      pages: [
        { url: '/', type: 'ProfilePage' },
        { url: 'https://studio.mara.example', title: 'Okafor Studio', description: 'Her studio, and its shop.', section: 'Elsewhere' },
      ],
      sections: [
        {
          title: 'Projects',
          links: [
            { title: 'Linha chair', url: 'https://studio.mara.example/linha', description: 'A stacking chair in ash and steel, 2026.' },
          ],
        },
      ],
      questions: [
        { question: 'Who is Mara Okafor?', answer: 'A product designer in Lisbon. She designs furniture and runs Okafor Studio.' },
        { question: 'How do I contact her?', answer: 'Email hello@mara.example.' },
      ],
      exclude: ['/drafts/**'],
    }),
  ],
});
