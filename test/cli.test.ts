import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const cli = new URL('../src/cli.ts', import.meta.url).pathname;
const kutip = (args: string[], cwd: string) =>
  run(process.execPath, [cli, ...args], { cwd }).then(
    (r) => ({ code: 0, out: r.stdout, err: r.stderr }),
    (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout, err: e.stderr }),
  );

describe('kutip build', () => {
  let dir: string;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kutip-cli-'));
    await mkdir(join(dir, 'dist/about'), { recursive: true });
    await writeFile(join(dir, 'dist/index.html'), '<!doctype html><html lang="en"><head><title>Ada</title></head><body><main><h1>Ada</h1></main></body></html>');
    await writeFile(join(dir, 'dist/about/index.html'), '<!doctype html><html lang="en"><head><title>About | Ada</title><meta name="description" content="Who Ada is."></head><body><main><h1>About</h1></main></body></html>');
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('needs the address and the name', async () => {
    const r = await kutip(['build'], dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /needs your site's address and name/);
  });

  test('writes the files and adds JSON-LD, from flags', async () => {
    const r = await kutip(['build', 'dist', '--url', 'https://ada.example', '--name=Ada'], dir);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Read 2 pages/);
    assert.match(r.out, /Wrote llms\.txt, llms-full\.txt, sitemap\.xml, robots\.txt, IndexNow key \([0-9a-f]{32}\.txt\)/);
    assert.match(r.out, /Wrote a Markdown copy of 2 pages/);
    assert.match(r.out, /Added JSON-LD to 2 pages/);
    assert.match(r.out, /\nWorth adding:\n  - Add a description: .*\n  - Say who is behind the site/);
    assert.match(r.out, /After you deploy: npx kutip indexnow https:\/\/ada\.example\n$/);
    assert.match(await readFile(join(dir, 'dist/llms.txt'), 'utf8'), /- \[About\]\(https:\/\/ada\.example\/about\/\): Who Ada is\./);
    assert.match(await readFile(join(dir, 'dist/about/index.html'), 'utf8'), /<script type="application\/ld\+json">.*"@id":"https:\/\/ada\.example\/about\/#webpage"/);
  });

  test('reads kutip.config.json, writes its own files again, and keeps yours', async () => {
    // (the folder still has last build's files, as Hugo's public/ would: they're kutip's, so they're written again)
    await writeFile(join(dir, 'kutip.config.json'), JSON.stringify({ url: 'https://ada.example', name: 'Ada', description: 'A mathematician.' }));
    const r = await kutip(['build'], dir);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Wrote llms\.txt, llms-full\.txt, sitemap\.xml, robots\.txt/);
    assert.doesNotMatch(r.out, /Kept your own|Added JSON-LD/);
    assert.match(await readFile(join(dir, 'dist/llms.txt'), 'utf8'), /^# Ada\n\n> A mathematician\.\n/);
    // (one you've changed is yours)
    await writeFile(join(dir, 'dist/robots.txt'), `${await readFile(join(dir, 'dist/robots.txt'), 'utf8')}Disallow: /private/\n`);
    const again = await kutip(['build'], dir);
    assert.match(again.out, /Wrote llms\.txt, llms-full\.txt, sitemap\.xml, IndexNow key/);
    assert.match(again.out, /Kept your own robots\.txt/);
    assert.match(await readFile(join(dir, 'dist/robots.txt'), 'utf8'), /Disallow: \/private\/\n$/);
  });

  test('says so when the folder is missing', async () => {
    // (and when an IndexNow key in the environment isn't one)
    const bad = await run(process.execPath, [cli, 'build', 'dist', '--url', 'https://ada.example', '--name', 'Ada'], { cwd: dir, env: { ...process.env, INDEXNOW_KEY: 'no spaces' } }).then(
      () => ({ code: 0, err: '' }),
      (e: { code: number; stderr: string }) => ({ code: e.code, err: e.stderr }),
    );
    assert.equal(bad.code, 1);
    assert.match(bad.err, /"no spaces" isn't an IndexNow key/);
    const r = await kutip(['build', 'out', '--url', 'https://ada.example', '--name', 'Ada'], dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /There's no out folder here/);
  });
});

describe('kutip indexnow', () => {
  let dir: string;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kutip-indexnow-'));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('needs to know which site', async () => {
    const r = await kutip(['indexnow'], dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /Which site\?/);
  });

  test('refuses a key that isn\'t one, and says when IndexNow is off', async () => {
    const bad = await kutip(['indexnow', 'https://ada.example', '--key', 'short'], dir);
    assert.equal(bad.code, 1);
    assert.match(bad.err, /"short" isn't an IndexNow key/);
    await writeFile(join(dir, 'kutip.config.json'), JSON.stringify({ url: 'https://ada.example', name: 'Ada', indexnow: false }));
    const off = await kutip(['indexnow'], dir);
    assert.equal(off.code, 1);
    assert.match(off.err, /IndexNow is off/);
  });
});
