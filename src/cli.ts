#!/usr/bin/env node
// kutip command line:
//   kutip build [dir]    after any static build: writes llms.txt, llms-full.txt,
//                        sitemap.xml and robots.txt, and adds JSON-LD to every page
//   kutip check <url>    audits a live site for AI answer engines and search
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { check, formatReport } from './check.ts';
import { buildDir, type BuildOptions } from './node.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

// flags: --name value, --name=value, or --json alone
const VALUED = new Set(['url', 'name', 'description', 'config', 'timeout']);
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
  kutip build [dir]       After your build: write llms.txt, llms-full.txt, sitemap.xml
                          and robots.txt into dir (default: dist), and add JSON-LD to
                          every page that has none
    --url <address>       Your site's address, such as https://your-site.com
    --name <name>         The person, product or company
    --description <text>  One or two sentences on who or what it is
    --config <file>       Read the options from a JSON file (default: kutip.config.json)

  kutip check <url>       Check a live site: llms.txt, sitemap, JSON-LD, robots.txt
    --json                Print the report as JSON
    --timeout <seconds>   Wait this long for each request (default 15)

Both exit with 1 when something needs fixing, so you can run them in CI.
Docs: https://kutip.dev/docs
`;

async function build(): Promise<number> {
  const dir = resolve(rest[0] ?? 'dist');
  if (!existsSync(dir)) {
    console.error(`There's no ${rest[0] ?? 'dist'} folder here. Build your site first, or name its build folder: kutip build out`);
    return 1;
  }
  const configFile = resolve(flag('config') ?? 'kutip.config.json');
  let options: Partial<BuildOptions> = {};
  if (existsSync(configFile)) {
    try {
      options = JSON.parse(readFileSync(configFile, 'utf8')) as Partial<BuildOptions>;
    } catch (error) {
      console.error(`${configFile} isn't valid JSON: ${error instanceof Error ? error.message : error}`);
      return 1;
    }
  } else if (flag('config')) {
    console.error(`There's no ${flag('config')}.`);
    return 1;
  }
  for (const key of ['url', 'name', 'description'] as const) if (flag(key)) options[key] = flag(key);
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
  const result = await buildDir(dir, options as BuildOptions);
  const listed = result.pages.filter((p) => !p.noindex).length;
  console.log(`kutip build ${rest[0] ?? 'dist'}`);
  console.log(`  Read ${listed} ${listed === 1 ? 'page' : 'pages'}`);
  if (result.written.length) console.log(`  Wrote ${result.written.join(', ')}`);
  if (result.kept.length) console.log(`  Kept your own ${result.kept.join(', ')}`);
  if (result.jsonLd) console.log(`  Added JSON-LD to ${result.jsonLd} ${result.jsonLd === 1 ? 'page' : 'pages'}`);
  if (listed === 0) {
    console.error(`  No pages found in ${dir}. Is it your build folder?`);
    return 1;
  }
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
  console.error(`Unknown command "${command}".\n\n${help}`);
  return 1;
}

process.exitCode = await main();
