# Kutip

Open-source GEO for any website. Kutip makes your site easy for AI answer engines (ChatGPT, Claude, Perplexity) and search to read and cite.

*Kutip* is Indonesian for "to quote" or "to cite".

People ask AI now, and AI answers name a few sources: the sites it could reach, read and trust. Helping a site be one of them is called GEO (generative engine optimization), also AEO or AIO. Kutip does the technical part, after your build:

- **Access:** a `robots.txt` that lets the AI crawlers in, written only if you have none
- **Discovery:** a `sitemap.xml` of every page and its pictures
- **Reading:** `llms.txt` and `llms-full.txt`, your site in plain Markdown
- **Trust:** schema.org JSON-LD on every page, saying who is behind the site, joined by `@id`

A check command tells you what a live site is missing. Kutip has no dependencies and comes with types.

```bash
npx kutip check https://your-site.com
```

## Quick start (any site)

Kutip works on your build folder, so it works with whatever builds your site.

```bash
npm install --save-dev kutip
```

Put who you are in `kutip.config.json`:

```json
{
  "url": "https://your-site.com",
  "name": "Your Name",
  "description": "One line on who you are.",
  "owner": { "type": "Person", "name": "Your Name", "sameAs": ["https://github.com/you"] }
}
```

Run it after your build:

```json
"scripts": {
  "build": "vite build && kutip build dist"
}
```

Use your framework's build folder: `out` for Next.js (`output: 'export'`), `public` for Hugo, `_site` for Eleventy, `build` for SvelteKit's static adapter, `.output/public` for `nuxt generate`, `dist` for Vite and Astro. Each build writes the four files into it and adds JSON-LD to every page that has none:

```
kutip build dist
  Read 12 pages
  Wrote llms.txt, llms-full.txt, sitemap.xml, robots.txt
  Added JSON-LD to 12 pages
```

The essentials also work as flags: `npx kutip build dist --url https://your-site.com --name "Your Name"`. If you already have one of these files, or a page has its own JSON-LD, Kutip leaves yours alone.

## Astro

On Astro, the integration runs it on every build. It takes your address from `site`.

```js
import { defineConfig } from 'astro/config';
import kutip from 'kutip/astro';

export default defineConfig({
  site: 'https://your-site.com',
  integrations: [
    kutip({
      name: 'Your Name',
      description: 'One line on who you are.',
      owner: { type: 'Person', name: 'Your Name', sameAs: ['https://github.com/you'] },
    }),
  ],
});
```

Each page gets its JSON-LD at the end of the build. To set a page's type (a profile, an article) or add your own schema.org nodes, put `<Kutip />` in its `<head>`:

```astro
---
import Kutip from 'kutip/astro/Kutip.astro';
---
<head>
  <Kutip title="About" description="Who I am." type="AboutPage" />
</head>
```

## Options

The same options go in `kutip.config.json`, the Astro integration and `buildDir()`. Everything is optional except `name` and `url` (on Astro, `url` comes from `site`).

| Option | | |
|---|---|---|
| `url` | string | Your site's address |
| `name` | string | The person, product or company |
| `description` | string | One or two sentences. It opens llms.txt |
| `owner` | Person or Organization | Who the site belongs to: `name`, `url`, `image` or `logo`, `jobTitle`, `email`, `sameAs` (profiles elsewhere), `worksFor`, `address`, `knowsAbout`, `id` |
| `image` | string | The site's share image or logo |
| `about` | string | A longer paragraph for llms.txt, in Markdown |
| `facts` | string[] | Short facts for llms.txt ("Based in: Lisbon"). Made from `owner` if you leave it out |
| `sections` | `{ title, text?, links? }[]` | Your own parts of llms.txt, such as projects or products |
| `questions` | `{ question, answer }[]` | Questions people ask, answered. They end llms.txt |
| `pages` | `{ url, ... }[]` | Change pages by URL (`{ "url": "/", "type": "ProfilePage" }`), or add pages that aren't in the build |
| `exclude` | string[] | Paths to leave out: `/drafts/**`, `/tags/*` |
| `optional` | string[] | Paths to list under "Optional" in llms.txt |
| `groups` | object | Section names by path: `{ "/blog/": "Blog" }`. By default, pages are grouped by their first folder |
| `language` | string | Defaults to `en` |
| `lastmod` | `"build"` | Dates pages in the sitemap with the build date when they don't have their own |
| `jsonLd` | boolean | Add JSON-LD to pages that have none. Defaults to true |
| `llms`, `llmsFull`, `sitemap`, `robots` | boolean | Turn off a file. `robots` can also be `{ "disallow": ["/api/"] }` |

## Check a live site

```bash
npx kutip check https://example.com
```

```
kutip check https://example.com/

  ! Page           title, canonical and language
  ✗ JSON-LD        none found
  ✗ llms.txt       not found (HTTP 404)
  · llms-full.txt  not found (optional)
  ! Sitemap        12 pages, in 1 sitemap (/sitemap-index.xml)
  ! robots.txt     keeps out GPTBot; lets in ClaudeBot, PerplexityBot and Google-Extended

To fix (5 things):
  1. JSON-LD: Add JSON-LD: a WebSite, its owner (Person or Organization) and the page.
  2. llms.txt: Add /llms.txt: a # title, a > one-line summary, then links to your pages.
  3. Page: Add a meta description: a sentence or two on who or what this is.
  4. Sitemap: Add "Sitemap: https://example.com/sitemap-index.xml" to robots.txt.
  5. robots.txt: Keeps out GPTBot (training). Fine if you mean it.
```

It checks the page basics, JSON-LD (valid, with a WebSite, an owner and a page, and its `@id` links resolve), llms.txt (there, plain text, with a title, summary and links), the sitemap (found through robots.txt or the usual addresses), and whether robots.txt lets in the crawlers that answer questions, search and train. Keeping out a training crawler is only a warning. It exits with 1 when something fails, so you can run it in CI. Add `--json` for the report as JSON.

Some hosts and CDNs (Cloudflare, for one) can block AI crawlers before they read robots.txt. If your robots.txt is fine but you still don't show up, check your host's bot settings.

## From code

```js
import { buildDir } from 'kutip/node'; // what `kutip build` runs
import { llmsTxt, llmsFullTxt, sitemapXml, pageGraph, jsonLd } from 'kutip'; // the core, any runtime
import { check, formatReport } from 'kutip/check'; // the check
```

The core turns a site's details into each file, in any JavaScript runtime. Also exported: `generate`, `robotsTxt`, `siteNodes`, `ids` (the `@id`s, to link your own nodes), `breadcrumbsFor`, `pageFromHtml` and `readHtml`. On a server that checks addresses people type in, pass `createSafeFetch()` from `kutip/node` to `check()`: it only connects to public internet addresses. The full docs are at [kutip.dev/docs](https://kutip.dev/docs).

## Notes

- Kutip reads HTML with a few careful patterns, not a full parser. It's built for the HTML that site builders write.
- In Astro, the files are written at the end of `astro build`, not in `astro dev`. With `output: 'server'`, only prerendered pages are in the build; add the others with `pages`.

## License

[MIT](LICENSE)

<br />

<div align="center">
<sub>Made by <a href="https://gilbertsambow.com">gilbertsambow</a> &amp; <a href="https://claude.com/claude-code">Claude</a>, with plain Markdown, a lot of @ids, and respect for every reader, human or not.</sub>
</div>
