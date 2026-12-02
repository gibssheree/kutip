# Kutip

Open-source GEO for any website. Kutip makes your site easy for AI answer engines (ChatGPT, Claude, Perplexity) and search to read and cite.

*Kutip* is Indonesian for "to quote" or "to cite".

People ask AI now, and AI answers name a few sources: the sites it could reach, read and trust. Helping a site be one of them is called GEO (generative engine optimization), also AEO or AIO. Kutip does the technical part, after your build:

- **Access:** a `robots.txt` that lets the AI crawlers in (Common Crawl's CCBot too, which gathers much of what language models learn from) and says in a `Content-Signal` line that your pages may be used for search, AI answers and training. Written only if you have none
- **Discovery:** a `sitemap.xml` of every page and its pictures, an Atom `feed.xml` of your dated pages, and an IndexNow ping that tells Bing and others which pages to read now
- **Reading:** `llms.txt` and `llms-full.txt`, your site in plain Markdown, and a Markdown copy of each page beside it (`/about/` → `/about/index.html.md`)
- **Trust:** schema.org JSON-LD on every page, saying who is behind the site, joined by `@id`

A check command tells you what a live site is missing. Kutip has no dependencies and comes with types. It's on npm as `@gilbeartss/kutip`, and its command is `kutip`.

```bash
npx @gilbeartss/kutip check https://your-site.com
```

## Quick start (any site)

Kutip works on your build folder, so it works with whatever builds your site.

```bash
npm install --save-dev @gilbeartss/kutip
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

Use your framework's build folder: `out` for Next.js (`output: 'export'`), `public` for Hugo, `_site` for Eleventy, `build` for SvelteKit's static adapter, `.output/public` for `nuxt generate`, `dist` for Vite and Astro. Each build writes the files into it and a Markdown copy beside each page. Into every page it adds JSON-LD (where there's none) and links to the page's Markdown copy, llms.txt and the feed:

```
kutip build dist
  Read 12 pages
  Wrote llms.txt, llms-full.txt, sitemap.xml, robots.txt, feed.xml, IndexNow key (3f9c….txt)
  Wrote a Markdown copy of 12 pages
  Added JSON-LD to 12 pages

After you deploy: npx kutip indexnow
```

The essentials also work as flags: `npx kutip build dist --url https://your-site.com --name "Your Name"`. If you already have one of these files, a Markdown file where a page's copy would go, a feed of your own, or a page with its own JSON-LD, Kutip leaves yours alone. It tells its own files from yours by their last line, a comment with a hash of the rest: in a build folder that isn't emptied before each build (Hugo's `public/`, Eleventy's `_site/`), it writes its own files again, and one you've edited becomes yours. The feed is written only when some pages say when they were published (`article:published_time`, or `datePublished` in their JSON-LD).

llms.txt still links to your pages, not their Markdown copies, so an answer engine that cites you sends people to the page. An assistant that opens a page while it answers finds the copy through the page's `<link rel="alternate" type="text/markdown">`.

## Astro

On Astro, the integration runs it on every build. It takes your address from `site`.

```js
import { defineConfig } from 'astro/config';
import kutip from '@gilbeartss/kutip/astro';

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
import Kutip from '@gilbeartss/kutip/astro/Kutip.astro';
---
<head>
  <Kutip title="About" description="Who I am." type="AboutPage" />
</head>
```

A page with the component says what it holds through its props: `questions` (`{ question, answer }[]`, the ones it shows) for a FAQ, `items` (`{ url, title }[]`) for a page that lists others.

## What the JSON-LD says

Every page's JSON-LD names the site and who is behind it, under the same `@id`s on every page, so engines join them into one entity. Then it says what the page holds, worked out from the page itself:

- **An article:** a page with a publish date (`article:published_time`) or `og:type` article is an `Article`, a `BlogPosting` in a blog's folder (`/blog/`, `/posts/`, `/notes/`…), with its author, dates, section and word count.
- **Questions and answers:** a page that answers two or more questions, in `<details>` whose `<summary>` asks or under headings that ask, is a `FAQPage` with each question and its answer, word for word. Answers over 300 words are sections of an article, not answers, and are left out. The `questions` in your config go on the home page too, the ones it shows: markup has to match what people can see.
- **A list of pages:** a folder's page with two or more pages in it (`/blog/` and its posts) is a `CollectionPage` with an `ItemList` of them, newest first.
- **Who is behind it:** a Person or an Organization. An organization can say its `kind` (`LocalBusiness`, `Restaurant`, `Corporation`, `NGO`…), `legalName`, `foundingDate`, `founder` (the owner, by the same name, is linked by `@id`), `address`, `areaServed`, `telephone` and `knowsAbout`. These open llms.txt too.

A type you set in `pages` wins over what Kutip works out. Each build also says what's missing for engines to know who you are: an owner, a description, profiles in `sameAs`. The strongest profile is a Wikidata or Wikipedia page, if you have one: it's how engines tell a name apart from others like it.

## Tell search engines what changed (IndexNow)

Search engines come back to a page when they get round to it. [IndexNow](https://www.indexnow.org) asks them to come now: one ping reaches Bing (whose index Copilot and ChatGPT search draw on), Yandex, Naver, Seznam and the others that share it.

`kutip build` writes the key file that proves the site is yours (`<key>.txt`, the key made from your address). Once the build is live, send the pages in your sitemap:

```bash
npx kutip indexnow https://your-site.com
```

```
Sent 12 pages to IndexNow (Bing, Yandex, Naver, Seznam and others): HTTP 202: accepted (the key file is checked next)
```

It reads the address from `kutip.config.json` when you leave it out, checks that the key file is live first, and sends every page in your live sitemap. `--since 2` sends only pages whose sitemap `lastmod` is from the last two days, for a step that runs after every deploy. `--dry-run` lists the pages and sends nothing. To use a key of your own, set `"indexnow": "your-key"` (8 to 128 letters, digits or dashes) or `INDEXNOW_KEY` for both commands; `"indexnow": false` turns it off. Google doesn't take IndexNow pings: it finds changes through your sitemap and feed.

Run it after the deploy, not in the build: until the new build is live, there's nothing new to read. In GitHub Actions, that's a step after your deploy step; on Netlify, a build plugin's `onSuccess`.

## Options

The same options go in `kutip.config.json`, the Astro integration and `buildDir()`. Everything is optional except `name` and `url` (on Astro, `url` comes from `site`).

| Option | | |
|---|---|---|
| `url` | string | Your site's address |
| `name` | string | The person, product or company |
| `description` | string | One or two sentences. It opens llms.txt |
| `owner` | Person or Organization | Who the site belongs to: `name`, `url`, `image` or `logo`, `jobTitle`, `email`, `sameAs` (profiles elsewhere), `worksFor`, `address` (`street`, `locality`, `region`, `postalCode`, `country`), `knowsAbout`, `id`. An Organization also takes `kind`, `legalName`, `foundingDate`, `founder`, `areaServed` and `telephone` |
| `image` | string | The site's share image or logo |
| `about` | string | A longer paragraph for llms.txt, in Markdown |
| `facts` | string[] | Short facts for llms.txt ("Based in: Lisbon"). Made from `owner` if you leave it out |
| `sections` | `{ title, text?, links? }[]` | Your own parts of llms.txt, such as projects or products |
| `questions` | `{ question, answer }[]` | Questions people ask, answered. They end llms.txt, and go in the home page's JSON-LD when it shows them |
| `pages` | `{ url, ... }[]` | Change pages by URL (`{ "url": "/", "type": "ProfilePage" }`), or add pages that aren't in the build |
| `exclude` | string[] | Paths to leave out: `/drafts/**`, `/tags/*` |
| `optional` | string[] | Paths to list under "Optional" in llms.txt |
| `groups` | object | Section names by path: `{ "/blog/": "Blog" }`. By default, pages are grouped by their first folder |
| `language` | string | Defaults to `en` |
| `lastmod` | `"build"` | Dates pages in the sitemap with the build date when they don't have their own |
| `jsonLd` | boolean | Add JSON-LD to pages that have none. Defaults to true |
| `markdown` | boolean | Write a Markdown copy of each page beside it and link it from the page. Defaults to true |
| `feed` | boolean | Write `feed.xml`, an Atom feed of the pages with a publish date, when the site has no feed of its own. Defaults to true |
| `indexnow` | boolean or string | Write the IndexNow key file. A string is your own key. Defaults to true |
| `llms`, `llmsFull`, `sitemap`, `robots` | boolean | Turn off a file. `robots` can also be `{ "disallow": ["/api/"] }`, and `{ "signals": { "aiTrain": false } }` changes its Content-Signal line (`search`, `aiInput`, `aiTrain`, each yes unless you say otherwise) |

## Check a live site

```bash
npx @gilbeartss/kutip check https://example.com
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

It checks the page basics, JSON-LD (valid, with a WebSite, an owner and a page, and its `@id` links resolve), llms.txt (there, plain text, with a title, summary and links), the sitemap (found through robots.txt or the usual addresses), whether robots.txt lets in the crawlers that answer questions, search and train, and whether its Content-Signal asks AI engines not to use your pages. Keeping out a training crawler is only a warning. It also looks for a Markdown copy of the page (the one the page links to, or its address with `.md` added). It exits with 1 when something fails, so you can run it in CI. Add `--json` for the report as JSON.

Some hosts and CDNs (Cloudflare, for one) can block AI crawlers before they read robots.txt. If your robots.txt is fine but you still don't show up, check your host's bot settings.

## From code

```js
import { buildDir } from '@gilbeartss/kutip/node'; // what `kutip build` runs
import { llmsTxt, llmsFullTxt, sitemapXml, pageGraph, jsonLd } from '@gilbeartss/kutip'; // the core, any runtime
import { check, formatReport } from '@gilbeartss/kutip/check'; // the check
```

The core turns a site's details into each file, in any JavaScript runtime. Also exported: `generate`, `robotsTxt`, `siteNodes`, `ids` (the `@id`s, to link your own nodes), `breadcrumbsFor`, `pageFromHtml`, `readHtml`, `pageMarkdown` and `markdownUrl` (a page's Markdown copy), `atomFeed`, and `submitIndexNow`, `indexNowKey` and `liveSitemap` (what `kutip indexnow` runs). On a server that checks addresses people type in, pass `createSafeFetch()` from `kutip/node` to `check()`: it only connects to public internet addresses. The full docs are at [kutip.dev/docs](https://kutip.dev/docs).

## Notes

- Kutip reads HTML with a few careful patterns, not a full parser. It's built for the HTML that site builders write.
- In Astro, the files are written at the end of `astro build`, not in `astro dev`. With `output: 'server'`, only prerendered pages are in the build; add the others with `pages`.
- Files written by Kutip 0.1.0 have no stamp on their last line, so a newer Kutip takes them for yours. In a build folder that isn't emptied before each build, delete them once.

## License

[MIT](LICENSE)

<br />

<div align="center">
<sub>Made by <a href="https://gilbertsambow.com">gilbertsambow</a>, with plain Markdown, a lot of @ids, and respect for every reader, human or not.</sub>
</div>
