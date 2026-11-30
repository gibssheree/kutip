import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { check } from '../src/check.ts';
import { BlockedAddressError, createSafeFetch, isPublicAddress } from '../src/safe-fetch.ts';

describe('isPublicAddress', () => {
  test('public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '54.254.124.121', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e']) assert.ok(isPublicAddress(ip), ip);
  });

  test('private, loopback, link-local, metadata and reserved ones', () => {
    for (const ip of [
      '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fe80::1', 'fd00:ec2::254', 'ff02::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2001:db8::1',
      'not-an-ip', '',
    ]) assert.ok(!isPublicAddress(ip), ip);
  });

  test('the edges of a range', () => {
    assert.ok(isPublicAddress('172.15.255.255'));
    assert.ok(isPublicAddress('172.32.0.0'));
    assert.ok(isPublicAddress('11.0.0.0'));
  });
});

describe('createSafeFetch', () => {
  let server: Server;
  let base: string;
  before(async () => {
    server = createServer((req, res) => {
      if (req.url === '/hello') return res.writeHead(200, { 'content-type': 'text/plain' }).end('hello');
      if (req.url === '/to-hello') return res.writeHead(302, { location: '/hello' }).end();
      if (req.url === '/to-metadata') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
      if (req.url === '/big') return res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(5000));
      if (req.url === '/gzip') return res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync('unzipped'));
      res.writeHead(404).end('nope');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  test('refuses localhost, private addresses and other ports, by default', async () => {
    const safe = createSafeFetch();
    await assert.rejects(safe(`${base}/hello`), BlockedAddressError); // (port, then address)
    await assert.rejects(safe('http://127.0.0.1/'), /isn't a public address/);
    await assert.rejects(safe('http://169.254.169.254/latest/meta-data/'), /isn't a public address/);
    await assert.rejects(safe('http://[::1]/'), /isn't a public address/);
    await assert.rejects(safe('http://localhost/'), /isn't public/);
    await assert.rejects(safe('file:///etc/passwd'), /Only http and https/);
    await assert.rejects(safe('http://user:pass@example.com/'), /user name or password/);
  });

  // (the rest let 127.0.0.1 through, and only it, to test against a local server)
  const local = (options = {}) => createSafeFetch({ allow: (ip) => ip === '127.0.0.1', ports: [Number(new URL(base).port)], ...options });

  test('fetches, follows redirects, and says where it ended up', async () => {
    const response = await local()(`${base}/to-hello`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'hello');
    assert.equal(response.url, `${base}/hello`);
  });

  test('checks every redirect: one to the metadata address is refused', async () => {
    await assert.rejects(local()(`${base}/to-metadata`), BlockedAddressError);
  });

  test('stops reading at the size cap, and unzips', async () => {
    assert.equal((await (await local({ maxBytes: 1000 })(`${base}/big`)).text()).length, 1000);
    assert.equal(await (await local()(`${base}/gzip`)).text(), 'unzipped');
  });

  test('works as the fetch for check()', async () => {
    const report = await check(base, { fetch: local() });
    assert.equal(report.finalUrl, `${base}/`);
    assert.equal(report.items.find((i) => i.id === 'llms.txt')?.status, 'fail');
  });
});
