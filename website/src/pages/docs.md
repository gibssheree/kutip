---
layout: ../layouts/Docs.astro
title: Docs
description: How to use Kutip, open-source GEO for any website. One command after your build (or the Astro integration), the four layers it writes, every option, and how to check a live site.
---

# Docs

Kutip is open-source GEO (generative engine optimization, also called AEO or AIO) for any website. It makes your site easy for AI answer engines (ChatGPT, Claude, Perplexity) and search to read and cite.

After your build, it writes `llms.txt`, `llms-full.txt`, `sitemap.xml` and `robots.txt`, and adds schema.org JSON-LD to every page. A check command tells you what a live site is missing. It has no dependencies and comes with types.

## Quick start

Kutip works on your site's build folder, so it works with whatever builds your site.

```bash
npm install --save-dev kutip
```

Tell it who you are, in `kutip.config.json` next to your `package.json`:

```json
{
  "url": "https://your-site.com",
  "name": "Your Name",
  "description": "One line on who you are.",
  "owner": { "type": "Person", "name": "Your Name", "sameAs": ["https://github.com/you"] }
}
```

Then run it after your build:

```json
"scripts": {
  "build": "vite build && kutip build dist"
}
```

Use your framework's build folder: `out` for Next.js (with `output: 'export'`), `public` for Hugo, `_site` for Eleventy, `build` for SvelteKit's static adapter, `.output/public` for `nuxt generate`, `dist` for Vite and Astro.

Every build now writes the four files into that folder and adds JSON-LD to every page that has none. Deploy as you always do. You can also pass the essentials as flags, without a config file:

```bash
npx kutip build dist --url https://your-site.com --name "Your Name"
```

## Astro

On Astro, use the integration instead: it runs on every build by itself. It takes your `site` address from the Astro config.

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

That's all you need: each page gets its JSON-LD at the end of the build. To set a page's type (a profile, an article) or add your own schema.org nodes, put the component in the page's `<head>`. A page that has it keeps its own.

```astro
---
import Kutip from 'kutip/astro/Kutip.astro';
---
<head>
  <Kutip title="About" description="Who I am." type="AboutPage" />
</head>
```

With `output: 'server'`, only prerendered pages are in the build. Add the others with `pages`.

## The four layers

Answer engines meet a site in this order. Kutip handles each one.

**Access: robots.txt.** It tells crawlers what they may read. Kutip writes one only if you have none. It lets every crawler in, names the AI ones (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, ClaudeBot, PerplexityBot, Google-Extended…), and points to your sitemap.

**Discovery: sitemap.xml.** It lists every public page, when it last changed, and the pictures on it, so crawlers find pages no link leads to.

**Reading: llms.txt and llms-full.txt.** `llms.txt` is your site in plain Markdown: a title, a one-line summary, a few facts, then every page with a line on it. AI tools can read it instead of working through menus, scripts and layout. It follows the convention at [llmstxt.org](https://llmstxt.org). It's young: some tools read it, others don't yet. `llms-full.txt` adds the full text of every page, so a tool can read the whole site in one go.

**Trust: JSON-LD.** It's schema.org data in each page's `<head>`. It says the site is a WebSite, who owns it (a Person or an Organization, with links to their profiles elsewhere), and what each page is. Every page uses the same `@id`s (`https://your-site.com/#website`, `https://your-site.com/#person`), so all the pages join up into one site that belongs to one owner. Search engines read it today, and answer engines that start from search results get it from there.

If you already have any of these (a file, a route, a page's own JSON-LD), Kutip leaves yours alone and says so.

## Options

The same options go in `kutip.config.json`, the Astro integration and `buildDir()`. Everything is optional except `name` and `url` (on Astro, `url` comes from `site`).

| Option | Type | What it does |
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

### Astro component props

| Prop | Type | What it does |
|---|---|---|
| `title` | string | The page's title, without the site name |
| `description` | string | Defaults to the site's |
| `type` | string | `WebPage` (default), `ProfilePage`, `AboutPage`, `CollectionPage`, `BlogPosting`, `Article`, or any schema.org type |
| `image` | string or string[] | The page's main picture |
| `published`, `modified` | string or Date | For articles |
| `breadcrumbs` | `{ name, url }[]` or `false` | Worked out from the URL unless you give them |
| `nodes` | object[] | More schema.org nodes for the page, such as a Product or an Event |
| `url` | string | The page's URL, if it differs from its address |
| `llmsLink` | boolean | Adds `<link rel="alternate">` to llms.txt. Defaults to true |

## Check a live site

Use the [checker](/check), or run it in a terminal:

```bash
npx kutip check https://your-site.com
```

It checks:

- **Page**: the home page answers, isn't `noindex`, and has a title, description, canonical URL and language
- **JSON-LD**: it's valid JSON, with a WebSite, a Person or Organization, and a page, and its `@id` links resolve
- **llms.txt**: it's there, it's text (not your home page sent back for every address), and it has a title, a summary and links
- **Sitemap**: from robots.txt, `/sitemap.xml` or `/sitemap-index.xml`, with how many pages and pictures it lists
- **robots.txt**: whether it lets in the crawlers that answer questions (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User), the search crawlers (Googlebot, Bingbot) and the training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended). Keeping out a training crawler is only a warning, since some sites choose to.

It exits with 1 when something fails, so you can run it in CI. Add `--json` for the report as JSON.

> Some hosts and CDNs (Cloudflare, for one) can block AI crawlers before they ever read robots.txt. If your robots.txt is fine but you still don't show up, check your host's bot settings.

## From code

### Any build folder

`buildDir()` is what `kutip build` runs:

```js
import { buildDir } from 'kutip/node';

const result = await buildDir('dist', { name: 'Your Name', url: 'https://your-site.com' });
// result.written, result.kept, result.jsonLd (how many pages got JSON-LD)
```

### Your own pipeline

The core turns a site's details into each file, in any JavaScript runtime:

```js
import { llmsTxt, sitemapXml, pageGraph, jsonLd } from 'kutip';

const site = {
  name: 'Your Name',
  url: 'https://your-site.com',
  owner: { type: 'Person', name: 'Your Name' },
  pages: [
    { url: '/', title: 'Your Name', type: 'ProfilePage' },
    { url: '/blog/hello', title: 'Hello', section: 'Blog', type: 'BlogPosting', published: '2026-09-14' },
  ],
};

llmsTxt(site); // the text of llms.txt
sitemapXml(site); // the XML of sitemap.xml
jsonLd(pageGraph(site, site.pages[1])); // for <script type="application/ld+json">
```

Also exported: `generate` (all three files at once), `llmsFullTxt`, `robotsTxt`, `siteNodes`, `ids` (the `@id`s, to link your own nodes), `breadcrumbsFor`, `pageFromHtml` and `readHtml` (read a built page).

### Run the check from code

```js
import { check, formatReport } from 'kutip/check';

const report = await check('https://your-site.com');
console.log(formatReport(report));
```

On a server that checks addresses people type in, pass `createSafeFetch()` from `kutip/node`. It only connects to public internet addresses on ports 80 and 443, checks every redirect, and caps each response, so nobody can point it at your own network:

```js
import { check } from 'kutip/check';
import { createSafeFetch } from 'kutip/node';

const report = await check(url, { fetch: createSafeFetch() });
```

## Notes

- Kutip reads HTML with a few careful patterns, not a full parser. It's built for the HTML that site builders write.
- Kutip is open source under the MIT licence.
