// The site's own facts, in one place (the config, the pages and the JSON-LD use them).
import pkg from 'kutip/package.json' with { type: 'json' };

export const site = {
  name: 'Kutip',
  url: process.env.SITE_URL ?? 'https://kutip.dev',
  description: 'Open-source GEO for any website. Kutip makes your site easy for ChatGPT, Claude, Perplexity and search to read and cite: it writes llms.txt, a sitemap and JSON-LD on every build, and checks what is missing.',
  version: pkg.version,
};

// TODO before launch: the GitHub address, once the repository exists.
export const links = {
  npm: 'https://www.npmjs.com/package/kutip',
  github: 'https://github.com/gibssheree/kutip',
};

/** Who's behind the site: the same @id as on gilbertsambow.com, so the two sites' data joins up. */
export const gilbert = {
  type: /** @type {const} */ ('Person'),
  id: 'https://gilbertsambow.com/#gilbert',
  name: 'Gilbert Sambow',
  url: 'https://gilbertsambow.com',
  jobTitle: 'Full Stack Software Engineer',
  address: { locality: 'Bali', country: 'Indonesia' },
  sameAs: ['https://github.com/gibssheree', 'https://www.linkedin.com/in/gilbert-sambow-b07968286/'],
};
