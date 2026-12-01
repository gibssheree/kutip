// The questions people ask, answered once: llms.txt ends with all of them
// (astro.config.mjs); the home page shows the ones marked `home`, and its
// JSON-LD has those as an FAQPage.
import { site } from './site.mjs';

export const faq = [
  {
    question: 'What is Kutip?',
    home: true,
    answer:
      'Open-source GEO for any website. After your build it writes llms.txt, a sitemap, robots.txt and JSON-LD, so ChatGPT, Claude, Perplexity and search can read and cite your site.',
  },
  {
    question: 'Is this GEO, AEO or AIO?',
    home: true,
    answer:
      'All three. They are names for the same thing: helping AI answer engines find, read and cite a site. Kutip does the technical part. Writing things worth quoting is yours.',
  },
  {
    question: 'Will AI answers cite my site if I use it?',
    home: true,
    answer:
      'No one can promise that: answer engines pick their own sources. Kutip makes yours easy to find, read and trust.',
  },
  {
    question: 'What is llms.txt?',
    answer:
      'A plain-Markdown summary of your site at /llms.txt, proposed in 2024 (llmstxt.org), that AI tools can read instead of your HTML. It is young: some tools read it, others don’t yet. So Kutip also writes what search engines read today: a sitemap and JSON-LD.',
  },
  {
    question: 'Will it overwrite my robots.txt or sitemap?',
    home: true,
    answer: 'No. If you already have one, or a page already has JSON-LD, Kutip leaves yours alone.',
  },
  {
    question: 'Is it only for Astro?',
    home: true,
    answer:
      'No. Run kutip build after the build of any static site: Next.js (static export), Nuxt, SvelteKit, Eleventy, Hugo, Gatsby, Vite or plain HTML. Astro also gets an integration.',
  },
  {
    question: 'How do I check my site?',
    answer: `Type your address at ${site.url}/check, or run npx kutip check your-site.com in a terminal. It looks at the page basics, JSON-LD, llms.txt, the sitemap and robots.txt, and lists what to fix.`,
  },
  {
    question: 'Does the checker keep what I check?',
    answer: 'No. It opens your public pages, keeps the report in memory for three minutes, and stores nothing else. No cookies, no tracking.',
  },
  {
    question: 'What does it cost?',
    home: true,
    answer: 'Nothing. It is open source (MIT), and the checker is free.',
  },
  {
    question: 'What does the name mean?',
    answer: 'Kutip is Indonesian for “to quote” or “to cite”.',
  },
];
