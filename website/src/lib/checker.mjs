// The public checker, in one place: what /api/check does, whether it runs in
// Astro (in development) or in the small production server (server/api.mjs).
// It checks only public internet addresses (createSafeFetch), keeps to the
// limits below, and stores nothing beyond a three-minute cache in memory.
// Plain JavaScript with no dependencies but kutip, so the server needs nothing else.
import { check } from 'kutip/check';
import { BlockedAddressError, createSafeFetch } from 'kutip/node';
import { site } from './site.mjs';

/** A sliding window: at most `max` hits per `ms` for each key. */
class Window {
  /** @param {number} max @param {number} ms */
  constructor(max, ms) {
    this.max = max;
    this.ms = ms;
    /** @type {Map<string, number[]>} */
    this.hits = new Map();
  }
  /** Records a hit; says whether it's allowed, and if not, how many seconds until it is. @param {string} key */
  take(key, now = Date.now()) {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((this.ms - (now - (recent[0] ?? now))) / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 50_000) for (const [k, times] of this.hits) if (times.every((t) => now - t >= this.ms)) this.hits.delete(k);
    return { ok: true, retryAfter: 0 };
  }
}

/** A small cache with an age limit and a size limit (the oldest goes first). */
class Cache {
  /** @param {number} ms @param {number} size */
  constructor(ms, size) {
    this.ms = ms;
    this.size = size;
    /** @type {Map<string, { at: number, value: unknown }>} */
    this.entries = new Map();
  }
  /** @param {string} key */
  get(key, now = Date.now()) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now - entry.at >= this.ms) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }
  /** @param {string} key @param {unknown} value */
  set(key, value, now = Date.now()) {
    this.entries.delete(key);
    this.entries.set(key, { at: now, value });
    while (this.entries.size > this.size) this.entries.delete(/** @type {string} */ (this.entries.keys().next().value));
  }
}

const limits = {
  perMinute: new Window(8, 60_000), // one visitor: 8 a minute
  perHour: new Window(60, 3_600_000), // and 60 an hour
  perSite: new Window(12, 60_000), // one site being checked: 12 a minute, whoever asks
  running: 0,
  maxRunning: 16,
  cache: new Cache(3 * 60_000, 2000), // the same address within three minutes, the same answer
};

/** The address to check, tidied (https:// added, the fragment dropped), or why it can't be checked. @param {string} input */
export function target(input) {
  const text = input.trim();
  if (!text) return { error: 'Type a website address, such as example.com.' };
  if (text.length > 2000) return { error: 'That address is too long.' };
  let url;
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

/** The visitor's address: the socket's, or behind our own proxy (Caddy, on this machine) the one it forwards. @param {string | null | undefined} forwardedFor @param {string} socketAddress */
export function visitor(forwardedFor, socketAddress) {
  const local = socketAddress === '127.0.0.1' || socketAddress === '::1' || socketAddress === '::ffff:127.0.0.1';
  const forwarded = forwardedFor?.split(',')[0]?.trim();
  return local && forwarded ? forwarded : socketAddress;
}

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
/** @param {number} status @param {unknown} body @param {Record<string, string>} [extra] */
const answer = (status, body, extra = {}) => ({ status, headers: { ...HEADERS, ...extra }, body: JSON.stringify(body) });
/** @param {number} status @param {string} code @param {string} message @param {Record<string, string>} [extra] */
const fail = (status, code, message, extra = {}) => answer(status, { error: { code, message } }, extra);

/**
 * Runs one check for one visitor. Answers with a status, headers and a JSON body,
 * for whichever server is asking.
 * @param {string} input the address to check (the ?url= parameter)
 * @param {string} who the visitor's address, for the limits
 */
export async function runCheck(input, who) {
  const parsed = target(input);
  if ('error' in parsed) return fail(400, 'bad-url', /** @type {string} */ (parsed.error));
  const url = /** @type {URL} */ (parsed.url);
  const key = url.href;

  const cached = limits.cache.get(key);
  if (cached) return answer(200, { report: cached.value, checkedAt: new Date(cached.at).toISOString(), cached: true });

  for (const window of [limits.perMinute, limits.perHour]) {
    const taken = window.take(who);
    if (!taken.ok) return fail(429, 'too-many', `That's a lot of checks. Try again in ${taken.retryAfter} seconds.`, { 'retry-after': String(taken.retryAfter) });
  }
  const perSite = limits.perSite.take(url.hostname);
  if (!perSite.ok) return fail(429, 'site-busy', `${url.hostname} was just checked many times. Try again in ${perSite.retryAfter} seconds.`, { 'retry-after': String(perSite.retryAfter) });
  if (limits.running >= limits.maxRunning) return fail(503, 'busy', 'The checker is busy. Try again in a few seconds.', { 'retry-after': '5' });

  limits.running++;
  // (the whole check gets 30 seconds, each request 10)
  const deadline = AbortSignal.timeout(30_000);
  const safe = createSafeFetch({ timeout: 10_000, maxBytes: 5 * 1024 * 1024 });
  /** @type {typeof fetch} */
  const fetchWithDeadline = (input, init) => safe(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
  try {
    const report = await check(key, { fetch: fetchWithDeadline, userAgent: `kutip-check/${site.version} (+${site.url}/check)` });
    const now = Date.now();
    limits.cache.set(key, report, now);
    return answer(200, { report, checkedAt: new Date(now).toISOString(), cached: false });
  } catch (error) {
    if (error instanceof BlockedAddressError || (error instanceof Error && error.cause instanceof BlockedAddressError)) {
      return fail(400, 'not-public', `${url.hostname} isn't on the public internet, so it can't be checked from here. Run npx kutip check on your own computer instead.`);
    }
    const reason =
      error instanceof Error
        ? error.name === 'TimeoutError' || error.name === 'AbortError'
          ? 'it took too long to answer'
          : error.cause instanceof Error
            ? error.cause.message
            : error.message
        : String(error);
    return fail(502, 'unreachable', `Couldn't reach ${url.hostname}: ${reason}.`);
  } finally {
    limits.running--;
  }
}
