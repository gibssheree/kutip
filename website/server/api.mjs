// The checker's server in production: GET /api/check?url=… and nothing else,
// on 127.0.0.1, behind Caddy (which serves the site's static files and passes
// /api/ here). No dependencies but kutip itself.
//
//   HOST=127.0.0.1 PORT=4331 node server/api.mjs
import http from 'node:http';
import { runCheck, visitor } from '../src/lib/checker.mjs';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 4331);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/api/check') {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' }).end('{"error":{"code":"not-found","message":"Not found."}}');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'application/json; charset=utf-8' }).end('{"error":{"code":"method","message":"Use GET."}}');
    return;
  }
  const forwarded = req.headers['x-forwarded-for'];
  const who = visitor(Array.isArray(forwarded) ? forwarded[0] : forwarded, req.socket.remoteAddress ?? '');
  try {
    const result = await runCheck(url.searchParams.get('url') ?? '', who);
    res.writeHead(result.status, result.headers).end(req.method === 'HEAD' ? undefined : result.body);
  } catch {
    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }).end('{"error":{"code":"server","message":"Something went wrong. Try again."}}');
  }
});

server.requestTimeout = 45_000;
server.headersTimeout = 10_000;
server.listen(port, host, () => console.log(`kutip checker on http://${host}:${port}/api/check`));

// stop cleanly when systemd asks
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
