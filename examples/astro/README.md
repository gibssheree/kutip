# Kutip with Astro

A small site for a made-up product designer, Mara Okafor, set up with Kutip.

- [`astro.config.mjs`](astro.config.mjs): the `kutip()` integration, with the site's owner, a few page changes, a hand-written section and questions
- [`src/layouts/Base.astro`](src/layouts/Base.astro): `<Kutip />` in the `<head>`

From the repository's root:

```bash
npm run example
```

That builds Kutip, then this site. Look in `examples/astro/dist` for `llms.txt`, `llms-full.txt`, `sitemap.xml` and `robots.txt`, and at the JSON-LD in the `<head>` of each page.
