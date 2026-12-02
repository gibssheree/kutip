#!/usr/bin/env node
// kutip command line:
//   kutip build [dir]      after any static build: writes llms.txt, llms-full.txt,
//                          sitemap.xml, a feed, the IndexNow key and robots.txt, a
//                          Markdown copy of each page, and adds JSON-LD to every page
//   kutip check <url>      audits a live site for AI answer engines and search
//   kutip indexnow [url]   after a deploy: tells IndexNow engines which pages changed
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { check, formatReport } from './check.ts';
import { indexNowKey, isIndexNowKey, keyFileUrl, liveSitemap, submitIndexNow } from './indexnow.ts';
import { buildDir, fileLabel, type BuildOptions } from './node.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

// flags: --name value, --name=value, or --json alone
const VALUED = new Set(['url', 'name', 'description', 'config', 'timeout', 'since', 'key']);
const args = process.argv.slice(2);
const flags = new Map<string, string | true>();
const words: string[] = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? '';
  if (arg === '-h' || arg === '-v') flags.set(arg === '-h' ? 'help' : 'version', true);
  else if (arg.startsWith('--')) {
    const [key = '', value] = arg.slice(2).split(/=(.*)/s);
    if (value !== undefined) flags.set(key, value);
    else if (VALUED.has(key) && args[i + 1] !== undefined && !args[i + 1]!.startsWith('--')) flags.set(key, args[++i]!);
    else flags.set(key, true);
  } else words.push(arg);
}
const flag = (key: string) => (typeof flags.get(key) === 'string' ? (flags.get(key) as string) : undefined);
const [command, ...rest] = words;

const help = `kutip ${pkg.version}: make your site easy for AI answer engines and search to read and cite.

Usage
  kutip build [dir]       After your build: write llms.txt, llms-full.txt, sitemap.xml,
                          robots.txt, a feed and the IndexNow key into dir (default:
                          dist), a Markdown copy of each page, and JSON-LD into every
                          page that has none (with its FAQ, its list of pages, or its
                          article, when it has one)
    --url <address>       Your site's address, such as https://your-site.com
    --name <name>         The person, product or company
    --description <text>  One or two sentences on who or what it is
    --config <file>       Read the options from a JSON file (default: kutip.config.json)

  kutip check <url>       Check a live site and score it for SEO, AEO, GEO and AIO,
                          with a plan of what to fix first
    --json                Print the report as JSON
    --timeout <seconds>   Wait this long for each request (default 15)

  kutip indexnow [url]    After you deploy: send the pages in your live sitemap to
                          IndexNow (Bing, Yandex, Naver, Seznam…), so they come and
                          read them now. The address defaults to the config's url
    --since <days>        Only pages whose sitemap lastmod is this recent
    --key <key>           Your own IndexNow key (default: the one kutip build wrote)
    --dry-run             List the pages, and send nothing

They exit with 1 when something needs fixing, so you can run them in CI.
Docs: https://kutip.dev/docs
`;

/** kutip.config.json (or --config), or {} when there's none; undefined (having said why) when it can't be read. */
function readConfig(): Partial<BuildOptions> | undefined {
  const configFile = resolve(flag('config') ?? 'kutip.config.json');
  if (existsSync(configFile)) {
    try {
      return JSON.parse(readFileSync(configFile, 'utf8')) as Partial<BuildOptions>;
    } catch (error) {
      console.error(`${configFile} isn't valid JSON: ${error instanceof Error ? error.message : error}`);
      return undefined;
    }
  }
  if (flag('config')) {
    console.error(`There's no ${flag('config')}.`);
    return undefined;
  }
  return {};
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function build(): Promise<number> {
  const dir = resolve(rest[0] ?? 'dist');
  if (!existsSync(dir)) {
    console.error(`There's no ${rest[0] ?? 'dist'} folder here. Build your site first, or name its build folder: kutip build out`);
    return 1;
  }
  const options = readConfig();
  if (!options) return 1;
  for (const key of ['url', 'name', 'description'] as const) if (flag(key)) options[key] = flag(key);
  // (the same key `kutip indexnow` reads, when it's set in the environment)
  if (options.indexnow === undefined && process.env.INDEXNOW_KEY) options.indexnow = process.env.INDEXNOW_KEY;
  if (!options.url || !options.name) {
    console.error('Kutip needs your site\'s address and name: kutip build dist --url https://your-site.com --name "Your Name"\n(or put "url" and "name" in kutip.config.json)');
    return 1;
  }
  try {
    new URL(options.url);
  } catch {
    console.error(`"${options.url}" isn't a full address. Start it with https://`);
    return 1;
  }
  let result: Awaited<ReturnType<typeof buildDir>>;
  try {
    result = await buildDir(dir, options as BuildOptions);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  const listed = result.pages.filter((p) => !p.noindex).length;
  console.log(`kutip build ${rest[0] ?? 'dist'}`);
  console.log(`  Read ${plural(listed, 'page')}`);
  if (result.written.length) console.log(`  Wrote ${result.written.map((name) => fileLabel(result, name)).join(', ')}`);
  if (result.kept.length) console.log(`  Kept your own ${result.kept.join(', ')}`);
  if (result.markdown) console.log(`  Wrote a Markdown copy of ${plural(result.markdown, 'page')}`);
  if (result.jsonLd) console.log(`  Added JSON-LD to ${plural(result.jsonLd, 'page')}`);
  if (listed === 0) {
    console.error(`  No pages found in ${dir}. Is it your build folder?`);
    return 1;
  }
  if (result.hints.length) console.log(['', 'Worth adding:', ...result.hints.map((h) => `  - ${h}`)].join('\n'));
  if (result.indexnowKey) console.log(`\nAfter you deploy: npx kutip indexnow${options.url && !existsSync(resolve(flag('config') ?? 'kutip.config.json')) ? ` ${options.url}` : ''}`);
  return 0;
}

async function checkSite(): Promise<number> {
  const url = rest[0];
  if (!url) {
    console.error('Which site? For example: kutip check https://example.com');
    return 1;
  }
  const seconds = Number(flag('timeout'));
  try {
    const report = await check(url, { timeout: seconds > 0 ? seconds * 1000 : undefined, userAgent: `kutip-check/${pkg.version} (+https://kutip.dev/check)` });
    if (flags.has('json')) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(formatReport(report, { color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR }));
    return report.ok ? 0 : 1;
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    console.error(`Couldn't reach ${url}: ${reason}`);
    return 2;
  }
}

async function indexnow(): Promise<number> {
  const config = readConfig();
  if (!config) return 1;
  const url = rest[0] ?? flag('url') ?? config.url;
  if (!url) {
    console.error('Which site? For example: kutip indexnow https://your-site.com (or put "url" in kutip.config.json)');
    return 1;
  }
  const site = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  if (config.indexnow === false && !flag('key')) {
    console.error('IndexNow is off in your config ("indexnow": false).');
    return 1;
  }
  const key = flag('key') ?? process.env.INDEXNOW_KEY ?? (typeof config.indexnow === 'string' ? config.indexnow : await indexNowKey(site));
  if (!isIndexNowKey(key)) {
    console.error(`"${key}" isn't an IndexNow key: use 8 to 128 letters, digits or dashes.`);
    return 1;
  }
  const seconds = Number(flag('timeout'));
  const timeout = seconds > 0 ? seconds * 1000 : undefined;
  const userAgent = `kutip/${pkg.version} (+https://kutip.dev)`;
  try {
    // the key file has to be live first: it's how the engines know the site is yours
    const keyFile = keyFileUrl(site, key);
    const live = await fetch(keyFile, { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(timeout ?? 15000) });
    if (!live.ok || (await live.text()).trim() !== key) {
      console.error(`The IndexNow key file isn't live at ${keyFile} (HTTP ${live.status}). Deploy the build that kutip build wrote it into, then run this again.`);
      return 1;
    }
    let pages = await liveSitemap(site, { timeout, userAgent });
    if (pages.length === 0) {
      console.error(`No sitemap with pages found for ${site}. kutip build writes one; is it deployed?`);
      return 1;
    }
    const since = Number(flag('since'));
    if (flags.has('since')) {
      if (!(since > 0)) {
        console.error('--since takes a number of days, such as --since 2');
        return 1;
      }
      const cutoff = Date.now() - since * 86_400_000;
      pages = pages.filter((p) => p.lastmod && Date.parse(p.lastmod) >= cutoff);
      if (pages.length === 0) {
        console.log(`No page in the sitemap changed in the last ${plural(since, 'day')} (by its lastmod). Nothing to send.`);
        return 0;
      }
    }
    const urls = pages.map((p) => p.url);
    if (flags.has('dry-run')) {
      console.log(`kutip indexnow would send ${plural(urls.length, 'page')}:`);
      for (const u of urls) console.log(`  ${u}`);
      return 0;
    }
    let result: Awaited<ReturnType<typeof submitIndexNow>>;
    try {
      result = await submitIndexNow(site, key, urls, { timeout, userAgent });
    } catch (error) {
      console.error(`Couldn't reach IndexNow: ${error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)}`);
      return 2;
    }
    if (result.skipped.length) console.log(`Left out ${plural(result.skipped.length, 'page')} on another host (IndexNow takes one host at a time).`);
    if (!result.ok) {
      console.error(`IndexNow didn't take them: ${result.message}`);
      return 1;
    }
    console.log(`Sent ${plural(result.sent.length, 'page')} to IndexNow (Bing, Yandex, Naver, Seznam and others): ${result.message}`);
    return 0;
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    console.error(`Couldn't reach ${site}: ${reason}`);
    return 2;
  }
}

async function main(): Promise<number> {
  if (flags.has('version')) {
    console.log(pkg.version);
    return 0;
  }
  if (!command || command === 'help' || flags.has('help')) {
    console.log(help);
    return 0;
  }
  if (command === 'build') return build();
  if (command === 'check') return checkSite();
  if (command === 'indexnow') return indexnow();
  console.error(`Unknown command "${command}".\n\n${help}`);
  return 1;
}

process.exitCode = await main();
