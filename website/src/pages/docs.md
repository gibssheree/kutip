---
layout: ../layouts/Docs.astro
title: Docs
description: How to use Kutip. Add it to an Astro site or any static site, what each file it writes is for, every option, and how to check a live site.
---

# Docs

Kutip makes your website easy for AI answer engines (ChatGPT, Claude, Perplexity) and search to read and cite. It writes `llms.txt`, `llms-full.txt` and `sitemap.xml` from your built pages, and puts schema.org JSON-LD on each page. A check command tells you what a live site is missing.

It has no dependencies and comes with types.

## Install

```bash
npm install kutip
```

## Astro

Add the integration to `astro.config.mjs`. Kutip needs your `site` address to write full URLs.

```js
import { defineConfig } from 'astro/config';
import kutip from 'kutip/astro';

export default defineConfig({
  site: 'https://example.com',
  integrations: [
    kutip({
      name: 'Mara Okafor',
      description: 'Mara Okafor is a product designer in Lisbon who designs furniture.',
      owner: {
        type: 'Person', // or 'Organization'
        name: 'Mara Okafor',
        jobTitle: 'Product designer',
        sameAs: ['https://github.com/mara', 'https://www.linkedin.com/in/mara'],
      },
    }),
  ],
});
```

Put the component in your layout's `<head>`:

```astro
---
import Kutip from 'kutip/astro/Kutip.astro';
const { title, description } = Astro.props;
---
<head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <Kutip title={title} description={description} />
</head>
```

Run `astro build`. Your `dist` folder now has:

- `llms.txt` and `llms-full.txt`
- `sitemap.xml`, with the pictures on each page
- `robots.txt`, only if you don't have one yet
- JSON-LD in the `<head>` of every page that uses `<Kutip />`

Kutip reads each built page for its title, description, canonical URL, headings and text. Pages marked `noindex`, error pages and redirects are left out. If you already have one of these files (in `public/` or as a route), Kutip leaves yours alone.

### Options

Everything is optional except `name`.

| Option | Type | What it does |
|---|---|---|
| `name` | string | The person, product or company |
| `description` | string | One or two sentences. It opens llms.txt |
| `owner` | Person or Organization | Who the site belongs to: `name`, `url`, `image` or `logo`, `jobTitle`, `email`, `sameAs` (profiles elsewhere), `worksFor`, `address`, `knowsAbout`, `id` |
| `image` | string | The site's share image or logo |
| `about` | string | A longer paragraph for llms.txt, in Markdown |
| `facts` | string[] | Short facts for llms.txt ("Based in: Lisbon"). Made from `owner` if you leave it out |
| `sections` | `{ title, text?, links? }[]` | Your own parts of llms.txt, such as projects or products |
| `questions` | `{ question, answer }[]` | Questions people ask, answered. They end llms.txt |
| `pages` | `{ url, ... }[]` | Change pages by URL (`{ url: '/', type: 'ProfilePage' }`), or add pages that aren't in the build |
| `exclude` | string[] | Paths to leave out: `/drafts/**`, `/tags/*` |
| `optional` | string[] | Paths to list under "Optional" in llms.txt |
| `groups` | object | Section names by path: `{ '/blog/': 'Blog' }`. By default, pages are grouped by their first folder |
| `language` | string | Defaults to `en` |
| `lastmod` | `'build'` | Dates pages in the sitemap with the build date when they don't have their own |
| `llms`, `llmsFull`, `sitemap`, `robots` | boolean | Turn off a file. `robots` can also be `{ disallow: ['/api/'] }` |
| `url` | string | Defaults to `site` and `base` from your Astro config |

### Component props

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

## What each file is for

**llms.txt** is your site in plain Markdown: a title, a one-line summary, a few facts, then lists of links with a line on each. AI assistants can read it instead of working through your HTML. It follows the convention at [llmstxt.org](https://llmstxt.org). It's young: some assistants read it, others don't yet.

**llms-full.txt** is the same, with the full text of every page in it, so a tool can read the whole site in one go.

**sitemap.xml** lists every public page, when it last changed, and the pictures on it. Search engines and AI crawlers use it to find your pages, and the pictures can turn up in image search.

**JSON-LD** is schema.org data in each page's `<head>`. It says the site is a WebSite, who owns it (a Person or an Organization, with links to their profiles elsewhere), and what each page is. Every page uses the same `@id`s (`https://example.com/#website`, `https://example.com/#person`), so all the pages join up into one site that belongs to one owner. Search engines read this today, and answer engines that use search results get it from there.

**robots.txt** tells crawlers what they may read. Kutip only writes one if you don't have one. It lets every crawler in, names the AI ones, and points to your sitemap.

## Check a live site

Use the [checker](/check), or run it in a terminal:

```bash
npx kutip check https://example.com
```

It checks:

- **Page**: the home page answers, isn't `noindex`, and has a title, description, canonical URL and language
- **JSON-LD**: it's valid JSON, with a WebSite, a Person or Organization, and a page, and its `@id` links resolve
- **llms.txt**: it's there, it's text (not your home page sent back for every address), and it has a title, a summary and links
- **Sitemap**: from robots.txt, `/sitemap.xml` or `/sitemap-index.xml`, with how many pages and pictures it lists
- **robots.txt**: whether it lets in the crawlers that answer questions (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User), the search crawlers (Googlebot, Bingbot) and the training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended). Keeping out a training crawler is only a warning, since some sites choose to.

It exits with 1 when something fails, so you can run it in CI. Add `--json` for the report as JSON.

> Some hosts and CDNs (Cloudflare, for one) can block AI crawlers before they ever read robots.txt. If your robots.txt is fine but you still don't show up, check your host's bot settings.

## Without Astro

### Any static site

Point `buildDir` at your build folder after you build (Next.js with `output: 'export'`, Eleventy, Hugo, Vite…). It takes the same options as the Astro integration, plus `url`:

```js
import { buildDir } from 'kutip/node';

await buildDir('out', {
  name: 'Mara Okafor',
  url: 'https://example.com',
  owner: { type: 'Person', name: 'Mara Okafor' },
});
```

### Your own build

The core turns a site's details into each file, in any JavaScript runtime:

```js
import { llmsTxt, sitemapXml, pageGraph, jsonLd } from 'kutip';

const site = {
  name: 'Mara Okafor',
  url: 'https://example.com',
  owner: { type: 'Person', name: 'Mara Okafor' },
  pages: [
    { url: '/', title: 'Mara Okafor', type: 'ProfilePage' },
    { url: '/blog/why-ash', title: 'Why ash', section: 'Blog', type: 'BlogPosting', published: '2026-09-14' },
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

const report = await check('https://example.com');
console.log(formatReport(report));
```

On a server that checks addresses people type in, pass `createSafeFetch()` from `kutip/node`. It only connects to public internet addresses on ports 80 and 443, checks every redirect, and caps each response, so nobody can point it at your own network:

```js
import { check } from 'kutip/check';
import { createSafeFetch } from 'kutip/node';

const report = await check(url, { fetch: createSafeFetch() });
```

## Notes

- In Astro, the files are written at the end of `astro build`, not in `astro dev`.
- With `output: 'server'`, only prerendered pages are in the build. Add the others with `pages`.
- Kutip reads HTML with a few careful patterns, not a full parser. It's built for the HTML that site builders write.
- Kutip is open source under the MIT licence.
