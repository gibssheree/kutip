# kutip.dev

The website for Kutip: the home page, the docs, the checker and privacy. Built with Astro, and it uses Kutip on itself, so its `llms.txt`, `llms-full.txt`, `sitemap.xml`, `robots.txt` and JSON-LD are Kutip's own output.

```bash
npm install
npm run dev     # http://localhost:4321
npm run build   # builds the kutip package, then the site, into dist/
npm start       # runs the built site on 127.0.0.1:4331
```

## How it's put together

- Every page is built as a static HTML file in `dist/client` (`index.html`, `docs.html`, `check.html`, `privacy.html`, `404.html`), along with the files Kutip writes.
- Only `/api/check` runs on the server (`src/pages/api/check.ts`). It runs `check()` from `kutip/check` with `createSafeFetch()` from `kutip/node`, so it only opens public internet addresses on ports 80 and 443. It also has rate limits (`src/lib/limits.ts`): 8 checks a minute and 60 an hour for each visitor, 12 a minute for each site being checked, 16 at once. Reports are cached for three minutes.
- The home page's examples are Kutip's real output for a made-up site (`src/lib/sample.ts`), generated at build time.

## In production

Caddy serves `dist/client` as static files, with clean URLs (`try_files {path} {path}.html`), and passes only `/api/*` to the Node process (`npm start`, on 127.0.0.1:4331). This is the same setup as granients.art and gilbertsambow.com.

Keep Caddy's access log off, or at least leave the query string out of it. The privacy page says no list of checked sites is kept.

## Before launch

- Register kutip.dev.
- Put the real GitHub address in `src/lib/site.mjs` (`links.github`), once the repository exists.
- Publish `kutip` to npm, so the npm links and `npx kutip` work.
