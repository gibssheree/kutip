# kutip.dev

The website for Kutip: the home page, the docs, the checker and privacy. Built with Astro, and it uses Kutip on itself, so its `llms.txt`, `llms-full.txt`, `sitemap.xml`, `robots.txt` and JSON-LD are Kutip's own output.

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # builds the kutip package, then the site, into dist/
```

## How it's put together

- Every page is a static HTML file in `dist/client`, along with the files Kutip writes.
- Only `/api/check` runs on a server. Its logic lives in `src/lib/checker.mjs`: it runs `check()` from `kutip/check` with `createSafeFetch()` from `kutip/node`, which only opens public internet addresses on ports 80 and 443.
- The checker has limits: 8 checks a minute and 60 an hour for each visitor, 12 a minute for each site being checked, and 16 at once. Reports are cached for three minutes.
- In development, Astro serves `/api/check` (`src/pages/api/check.ts`). In production, `server/api.mjs` does, with no dependencies but kutip itself.
- The home page's examples are Kutip's real output for a made-up site (`src/lib/sample.ts`).
- The questions on the home page (`src/lib/faq.mjs`) are also llms.txt's last section, and the page's FAQPage JSON-LD.
- `scripts/og.mjs` draws the share image and the icons. `scripts/word.mjs` draws the dithered fill of the footer's big "kutip".

## In production

On the server, Caddy serves `/var/www/kutip` and passes `/api/` to the checker on 127.0.0.1:4331. The checker runs from `/opt/kutip` as the `kutip-checker` service. This is the same server and setup as granients.art.

```bash
website/deploy/deploy.sh                # build, upload, restart the checker, check it answers
SKIP_BUILD=1 website/deploy/deploy.sh   # upload what's already built
```

### Once, on the server

1. Node 20 or newer: `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs`
2. A user for the checker, and the folders:
   ```bash
   sudo useradd --system --no-create-home --shell /usr/sbin/nologin kutip
   sudo mkdir -p /var/www/kutip /opt/kutip
   sudo chown deploy:deploy /var/www/kutip /opt/kutip
   ```
3. The service: copy `deploy/kutip-checker.service` to `/etc/systemd/system/`, then `sudo systemctl daemon-reload && sudo systemctl enable kutip-checker`.
4. Let `deploy` restart it, and nothing else: add `deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart kutip-checker` with `sudo visudo -f /etc/sudoers.d/kutip`.
5. Caddy: add `deploy/Caddyfile` to the server's Caddy config next to granients.art's (one file can hold both sites, or the main file can `import` this one), then `sudo systemctl reload caddy`.
6. DNS (at the registrar): an A record for `kutip.dev` and a CNAME for `www`, both pointing at the server (54.254.124.121). Once `dig kutip.dev` returns it, reload Caddy so it gets the certificate at once.

Caddy keeps no access log for kutip.dev. Leave it that way: the privacy page says no list of checked sites is kept.

## Before launch

- Register kutip.dev.
- Create the GitHub repository, and put its address in `src/lib/site.mjs` (`links.github`).
- Publish `kutip` to npm, so the npm links and `npx kutip` work.
