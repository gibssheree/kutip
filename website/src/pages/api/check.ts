// GET /api/check?url=example.com: runs `kutip check` on a live site and
// answers with the report as JSON. It fetches only public internet
// addresses (createSafeFetch), keeps to the limits in lib/limits.ts, and
// stores nothing beyond a three-minute cache in memory.
import type { APIRoute } from 'astro';
import { check, type CheckReport } from 'kutip/check';
import { BlockedAddressError, createSafeFetch } from 'kutip/node';
import { limits } from '../../lib/limits';
import { site } from '../../lib/site.mjs';

export const prerender = false;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });

const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) => json({ error: { code, message } }, status, headers);

/** The address to check, tidied (https:// added, the fragment dropped), or why it can't be checked. */
export function target(input: string): { url: URL } | { error: string } {
  const text = input.trim();
  if (!text) return { error: 'Type a website address, such as example.com.' };
  if (text.length > 2000) return { error: 'That address is too long.' };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { error: `"${text.slice(0, 80)}" isn't a website address.` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: 'Only http and https addresses can be checked.' };
  if (url.username || url.password) return { error: 'Leave the user name and password out of the address.' };
  if (url.port && url.port !== '80' && url.port !== '443') return { error: `Only sites on the usual web ports can be checked from here, not :${url.port}. Run npx kutip check on your own computer instead.` };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host.includes('.') && !host.includes(':')) return { error: `"${host}" isn't a public website address.` };
  url.hash = '';
  return { url };
}

/** The visitor's address: the socket's, or behind our own proxy (Caddy, on this machine) the one it forwards. */
function visitor(request: Request, clientAddress: string): string {
  const local = clientAddress === '127.0.0.1' || clientAddress === '::1' || clientAddress === '::ffff:127.0.0.1';
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return local && forwarded ? forwarded : clientAddress;
}

export const GET: APIRoute = async ({ url, request, clientAddress }) => {
  const parsed = target(url.searchParams.get('url') ?? '');
  if ('error' in parsed) return fail(400, 'bad-url', parsed.error);
  const key = parsed.url.href;

  const cached = limits.cache.get(key);
  if (cached) return json({ report: cached.value, checkedAt: new Date(cached.at).toISOString(), cached: true });

  const who = visitor(request, clientAddress);
  for (const window of [limits.perMinute, limits.perHour]) {
    const taken = window.take(who);
    if (!taken.ok) return fail(429, 'too-many', `That's a lot of checks. Try again in ${taken.retryAfter} seconds.`, { 'retry-after': String(taken.retryAfter) });
  }
  const perSite = limits.perSite.take(parsed.url.hostname);
  if (!perSite.ok) return fail(429, 'site-busy', `${parsed.url.hostname} was just checked many times. Try again in ${perSite.retryAfter} seconds.`, { 'retry-after': String(perSite.retryAfter) });
  if (limits.running >= limits.maxRunning) return fail(503, 'busy', 'The checker is busy. Try again in a few seconds.', { 'retry-after': '5' });

  limits.running++;
  // (the whole check gets 30 seconds, each request 10)
  const deadline = AbortSignal.timeout(30_000);
  const safe = createSafeFetch({ timeout: 10_000, maxBytes: 5 * 1024 * 1024 });
  const fetchWithDeadline = ((input: string | URL | Request, init?: RequestInit) =>
    safe(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline })) as typeof fetch;
  try {
    const report: CheckReport = await check(key, { fetch: fetchWithDeadline, userAgent: `kutip-check/${site.version} (+${site.url}/check)` });
    const now = Date.now();
    limits.cache.set(key, report, now);
    return json({ report, checkedAt: new Date(now).toISOString(), cached: false });
  } catch (error) {
    if (error instanceof BlockedAddressError || (error instanceof Error && error.cause instanceof BlockedAddressError)) {
      return fail(400, 'not-public', `${parsed.url.hostname} isn't on the public internet, so it can't be checked from here. Run npx kutip check on your own computer instead.`);
    }
    const reason = error instanceof Error ? (error.name === 'TimeoutError' || error.name === 'AbortError' ? 'it took too long to answer' : (error.cause instanceof Error ? error.cause.message : error.message)) : String(error);
    return fail(502, 'unreachable', `Couldn't reach ${parsed.url.hostname}: ${reason}.`);
  } finally {
    limits.running--;
  }
};
