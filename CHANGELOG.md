# Changelog

## 1.0.0 (2026-12-02)

The first stable release: Kutip now tells engines when your site changes, gives them each page in Markdown, and says more about what each page holds and who is behind it.

### Added

- **More AI crawlers let in by name:** CCBot (Common Crawl), Applebot, DuckAssistBot, MistralAI-User, Meta-ExternalFetcher, Meta-ExternalAgent and Amazonbot.
- **Content-Signal** in the robots.txt Kutip writes (`search=yes, ai-input=yes, ai-train=yes`), set with `robots: { signals: { … } }`.
- **A Markdown copy of each page**, at its address with `.md` added (`/about/` → `/about/index.html.md`), linked from the page.
- **`feed.xml`**, an Atom feed of the pages with a publish date, listed in robots.txt as a sitemap and linked from every page.
- **IndexNow:** `kutip build` writes the key file, and `kutip indexnow` sends the pages in your live sitemap to Bing, Yandex, Naver, Seznam and the others, after you deploy.
- **What a page holds, in its JSON-LD:** an `Article` or `BlogPosting` for a page with a publish date; a `FAQPage` for a page that answers two or more questions; a `CollectionPage` with an `ItemList` for a folder's page that lists the pages in it. The config's `questions` go on the home page where it shows them.
- **More about who is behind it:** an Organization's `kind`, `legalName`, `foundingDate`, `founder`, `address`, `areaServed`, `telephone` and `knowsAbout`, in the JSON-LD and at the top of llms.txt.
- **Hints after each build** for what would help engines know who you are: an owner, a description, profiles in `sameAs`, a Wikidata or Wikipedia page.
- **`kutip check` scores** a site for SEO, AEO, GEO and AIO with a plan of what to fix first, asks for the home page as AI crawlers to see whether the server lets them in, reads a few other pages, and looks for a Markdown copy of the page and a Content-Signal that keeps AI answers out.
- The `<Kutip />` component takes `questions` and `items`.

### Changed

- Kutip is on npm as **`@gilbeartss/kutip`** (npm turned down the name `kutip` as too close to others). Install that, import from `@gilbeartss/kutip`, `@gilbeartss/kutip/astro` and so on; the command is still `kutip`.

If you're upgrading from 0.1.0:

- `kutip build` writes more by default: the Markdown copies, `feed.xml` (when pages have publish dates) and the IndexNow key file, and links to them from every page. Turn each off with `markdown: false`, `feed: false` or `indexnow: false`.
- The robots.txt Kutip writes (only when you have none) says your pages may be used for AI training. Say otherwise with `robots: { signals: { aiTrain: false } }`.
- Each file `kutip build` writes ends with a stamp line, so a build folder that isn't emptied before each build (Hugo's `public/`, Eleventy's `_site/`) gets Kutip's files written again instead of kept. Files from 0.1.0 have no stamp, so Kutip takes them for yours: delete them once.
- `pageFromHtml()` now sets a page's `type` (an article) and `questions` when the HTML shows them.
- `check()`'s report has an `audit` (the scores) and a `markdown` item.
