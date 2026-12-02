// kutip for Astro: after the build, reads every built page and writes
// llms.txt, llms-full.txt, sitemap.xml, a Markdown copy of each page, a feed
// of the dated ones, the IndexNow key (and robots.txt if there's none) into
// the output. The <Kutip /> component (kutip/astro/Kutip.astro) puts
// each page's JSON-LD in its <head>, from the same config.
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { buildDir, fileLabel, type BuildOptions } from '../node.ts';
import type { Page, SiteConfig } from '../types.ts';

export interface KutipOptions extends Omit<BuildOptions, 'url' | 'keep'> {
  /** The site's address. Defaults to `site` (and `base`) in your Astro config. */
  url?: string;
}

/** What the <Kutip /> component reads, from `virtual:kutip`. */
export interface ComponentConfig {
  site: Omit<SiteConfig, 'pages' | 'sections' | 'questions' | 'about' | 'facts'>;
  /** Page changes by URL from the config (a page's type, description…). */
  pages: (Partial<Page> & { url: string })[];
  base: string;
  trailingSlash: 'always' | 'never' | 'ignore' | 'preserve';
  format: 'directory' | 'file' | 'preserve';
}

const FILES = ['/llms.txt', '/llms-full.txt', '/sitemap.xml', '/robots.txt', '/feed.xml'];
const VIRTUAL = 'virtual:kutip';

export default function kutip(options: KutipOptions): AstroIntegration {
  let url: string | undefined;
  let trailingSlash: BuildOptions['trailingSlash'];
  const keep = new Set<string>();

  return {
    name: 'kutip',
    hooks: {
      'astro:config:setup': ({ config, updateConfig, logger }) => {
        url = options.url ?? (config.site ? new URL(config.base, config.site).href : undefined);
        if (!url) logger.warn('Add `site` to your Astro config (your address, such as https://example.com), so Kutip can write full URLs. Skipping for now.');
        const format = config.build.format;
        const slash = config.trailingSlash as ComponentConfig['trailingSlash'];
        trailingSlash = slash === 'always' || slash === 'never' ? slash : 'ignore';
        const { pages, sections, questions, about, facts, exclude, optional, groups, llms, llmsFull, sitemap, robots, lastmod, jsonLd, markdown, feed, indexnow, ...site } = options;
        const component: ComponentConfig = {
          site: { ...site, url: url ?? '' },
          pages: pages ?? [],
          base: config.base,
          trailingSlash: slash,
          format,
        };
        updateConfig({
          vite: {
            plugins: [
              {
                name: 'kutip',
                resolveId: (id: string) => (id === VIRTUAL ? `\0${VIRTUAL}` : undefined),
                load: (id: string) => (id === `\0${VIRTUAL}` ? `export default ${JSON.stringify(component)};` : undefined),
              },
            ],
            // (bundled, so its <Kutip /> can read virtual:kutip: by its npm name, or `kutip` where a site links it by that)
            ssr: { noExternal: ['@gilbeartss/kutip', 'kutip'] },
          },
        });
      },
      'astro:routes:resolved': ({ routes }) => {
        // (a route of your own for one of the files: it's yours, kutip won't write over it)
        keep.clear();
        for (const route of routes) {
          if (route.origin !== 'internal' && route.pathname && FILES.includes(route.pathname)) keep.add(route.pathname.slice(1));
        }
      },
      'astro:build:done': async ({ dir, logger }) => {
        if (!url) return;
        const result = await buildDir(fileURLToPath(dir), { ...options, url, trailingSlash: options.trailingSlash ?? trailingSlash, keep: [...keep] });
        const listed = result.pages.filter((p) => !p.noindex).length;
        const pages = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;
        if (result.written.length) logger.info(`Wrote ${result.written.map((name) => fileLabel(result, name)).join(', ')} (${pages(listed)}).`);
        if (result.kept.length) logger.info(`Kept your own ${result.kept.join(', ')}.`);
        if (result.markdown) logger.info(`Wrote a Markdown copy of ${pages(result.markdown)}.`);
        if (result.jsonLd) logger.info(`Added JSON-LD to ${pages(result.jsonLd)} that had none.`);
        for (const hint of result.hints) logger.info(`Worth adding: ${hint}`);
        if (result.indexnowKey) logger.info(`After you deploy, \`npx kutip indexnow ${url}\` tells Bing and the other IndexNow engines what changed.`);
      },
    },
  };
}
