---
layout: ../layouts/Docs.astro
title: Privacy
description: What kutip.dev and its checker do with the addresses you check. Nothing is stored, there are no cookies and no tracking.
toc: false
---

# Privacy

kutip.dev has no accounts, no cookies, no ads and no tracking.

## The checker

When you check a site, our server opens that site's public pages the way an AI crawler would: the home page, `/llms.txt`, `/llms-full.txt`, `/robots.txt` and the sitemap. It identifies itself as `kutip-check`.

- The report is kept in memory for three minutes, so checking the same address again is instant. Then it's gone.
- To keep the checker fair, the server counts checks from each visitor's IP address for up to an hour. The counts are kept in memory only, and never written down.
- We don't keep a list of the sites people check.
- The checker only opens public internet addresses.

## The package

The `kutip` package runs on your own computer or server. It sends nothing anywhere. `npx kutip check` fetches only the site you ask it to.

## Fonts and files

Everything on kutip.dev is served from kutip.dev, so opening it sends no requests to anyone else.
