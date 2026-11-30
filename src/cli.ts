#!/usr/bin/env node
// kutip command line: `kutip check <url>` audits a live site for AI
// answer engines and search.
import { readFileSync } from 'node:fs';
import { check, formatReport } from './check.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('-')));
const [command, ...words] = args.filter((a) => !a.startsWith('-'));

const help = `kutip ${pkg.version}: make your site easy for AI answer engines and search to read and cite.

Usage
  kutip check <url>     Check a live site: llms.txt, sitemap, JSON-LD, robots.txt
    --json                Print the report as JSON
    --timeout=<seconds>   Wait this long for each request (default 15)

Exits with 1 when something needs fixing, so you can run it in CI.
Docs: https://www.npmjs.com/package/kutip
`;

async function main(): Promise<number> {
  if (flags.has('--version') || flags.has('-v')) {
    console.log(pkg.version);
    return 0;
  }
  if (!command || command === 'help' || flags.has('--help') || flags.has('-h')) {
    console.log(help);
    return command && command !== 'help' ? 1 : 0;
  }
  if (command !== 'check') {
    console.error(`Unknown command "${command}".\n\n${help}`);
    return 1;
  }
  const url = words[0];
  if (!url) {
    console.error('Which site? For example: kutip check https://example.com');
    return 1;
  }
  const timeoutFlag = args.find((a) => a.startsWith('--timeout='));
  const timeout = timeoutFlag ? Number(timeoutFlag.split('=')[1]) * 1000 : undefined;
  try {
    const report = await check(url, { timeout: timeout && timeout > 0 ? timeout : undefined, userAgent: `kutip-check/${pkg.version} (+https://www.npmjs.com/package/kutip)` });
    if (flags.has('--json')) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(formatReport(report, { color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR }));
    return report.ok ? 0 : 1;
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    console.error(`Couldn't reach ${url}: ${reason}`);
    return 2;
  }
}

process.exitCode = await main();
