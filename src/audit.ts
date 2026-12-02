// kutip check's scores. Four ways a site is met by the engines people ask,
// each a question with a score out of 100:
//
//   SEO  Search          can search engines crawl, index and show it?
//   AEO  Answers         can an answer be lifted straight off the page?
//   GEO  Generative AI   can AI engines reach it, read it, and find something to cite?
//   AIO  Entity & trust  does an AI know who is behind it, and trust it?
//
// Every signal scores 0 to 1 and has a weight. A pillar is the weighted
// average of its signals, capped when one thing blocks the rest (a noindex,
// AI crawlers kept out, text that only appears with JavaScript): nothing else
// counts until that's fixed. The overall score is the four pillars' average.
// The plan is found by simulation: fix one thing, score again, and keep the
// fix that gains the most for the work, until nothing is left worth doing.
//
// Pure functions, no fetching: check.ts gathers the facts, this scores them.
import { attributes, mainContent, readHtml, removeBlocks, tags, text, type HtmlInfo } from './html.ts';
import { CRAWLERS, isAllowed, signalsFor, type Crawler, type Robots } from './robots.ts';

export type Status = 'pass' | 'warn' | 'fail' | 'info';
export type Pillar = 'seo' | 'aeo' | 'geo' | 'aio';
/** How much work a fix is: Kutip writes it, a line or a setting, writing, or engineering. */
export type Effort = 'kutip' | 'quick' | 'content' | 'dev';

export const PILLARS: readonly { id: Pillar; name: string; title: string; question: string }[] = [
  { id: 'seo', name: 'SEO', title: 'Search', question: 'Can search engines crawl, index and show it?' },
  { id: 'aeo', name: 'AEO', title: 'Answers', question: 'Can an answer be lifted straight off the page?' },
  { id: 'geo', name: 'GEO', title: 'Generative AI', question: 'Can AI engines reach it, read it, and find something to cite?' },
  { id: 'aio', name: 'AIO', title: 'Entity & trust', question: 'Does an AI know who is behind it, and trust it?' },
];

/** A measured value against the range it should be in, for a benchmark chart. */
export interface Metric {
  value: number;
  unit: string;
  /** The range to be in. */
  target: [number, number];
  /** The chart's scale. */
  domain: [number, number];
  /** Where the target comes from. */
  source?: string;
}

export interface Signal {
  id: string;
  pillar: Pillar;
  label: string;
  /** 0 to 1. */
  score: number;
  /** How much it counts in its pillar (0: shown, not scored). */
  weight: number;
  status: Status;
  /** What was found, in a few words. */
  value: string;
  /** Why it matters, in a sentence. */
  why: string;
  /** What to do, when there's something to do. */
  fix?: string;
  effort: Effort;
  metric?: Metric;
}

export interface PillarScore {
  id: Pillar;
  name: string;
  title: string;
  question: string;
  score: number;
  /** The score before any cap. */
  raw: number;
  cap?: { at: number; reason: string };
  counts: Record<Status, number>;
}

export interface PlanStep {
  signal: string;
  pillar: Pillar;
  label: string;
  fix: string;
  effort: Effort;
  /** Points the overall score gains. */
  gain: number;
  /** The overall score after this step and the ones before it. */
  after: number;
}

export interface CrawlerRow extends Crawler {
  /** What robots.txt says for the page. */
  robots: 'allowed' | 'blocked' | 'no-file';
  /** What the server did when asked as this crawler, when it was asked. */
  probe?: { result: 'ok' | 'blocked' | 'challenge' | 'error'; status?: number };
}

export interface PageRow {
  url: string;
  path: string;
  status: number;
  title?: string;
  words: number;
  checks: { reachable: boolean; indexable: boolean; title: boolean; description: boolean; canonical: boolean; jsonLd: boolean; h1: boolean };
  /** 0 to 100. */
  score: number;
}

export interface Audit {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  pillars: PillarScore[];
  signals: Signal[];
  plan: PlanStep[];
  /** The score with every step of the plan done. */
  potential: number;
  crawlers: CrawlerRow[];
  pages: PageRow[];
  page: {
    url: string;
    title?: string;
    description?: string;
    language?: string;
    outline: { level: number; text: string }[];
    /** The start of what an AI crawler reads, as Markdown. */
    preview: string;
    words: number;
    readingMinutes: number;
    readingEase?: number;
  };
  /** True when the site turned the checker away (a bot check, or 401, 403, 429, 503): the scores then describe that, not the real page. */
  blocked: boolean;
  /** Things to know about how far to trust these numbers. */
  notes: string[];
}

// ─── reading a page ──────────────────────────────────────────────────────────

/** What one fetched page says, beyond the basics readHtml finds. */
export interface PageFacts {
  url: string;
  status: number;
  /** Milliseconds to fetch it, when timed. */
  ms?: number;
  bytes: number;
  info: HtmlInfo;
  hsts: boolean;
  lastModified?: string;
  noindex?: 'meta' | 'header';
  /** A bot check (a "Just a moment…" page) instead of the page. */
  challenge: boolean;
  viewport: boolean;
  og: { title: boolean; description: boolean; image: boolean; siteName?: string };
  twitterCard: boolean;
  author?: string;
  h1: number;
  /** Times a heading skips a level (an h2 then an h4). */
  skips: number;
  questions: string[];
  /** h2 to h4 headings. */
  sections: number;
  /** Sections whose heading is followed by a short answer: a 20–110 word paragraph or a list. */
  answerReady: number;
  /** Words in the first paragraph. */
  lead?: number;
  lists: number;
  tables: number;
  quotes: number;
  /** Words in the main content. */
  words: number;
  /** Words anywhere on the page, without scripts. */
  bodyWords: number;
  readingEase?: number;
  avgSentence?: number;
  /** Figures: percentages, amounts, numbers with units. */
  stats: number;
  sources: { count: number; authoritative: number };
  internal: string[];
  trust: { about: boolean; contact: boolean; privacy: boolean };
  images: number;
  imagesWithAlt: number;
  /** Visible text as a share of the HTML, in percent. */
  textRatio: number;
  /** Looks like an app shell that only fills in with JavaScript. */
  shell: boolean;
}

const words = (s: string) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
const SOCIAL = /(^|\.)(twitter|x|facebook|instagram|linkedin|youtube|tiktok|pinterest|threads|reddit|discord|t)\.(com|net|me|gg|co)$/i;
const AUTHORITY = /(\.gov|\.edu|\.int|\.ac\.[a-z]{2}|\.gov\.[a-z]{2}|\.edu\.[a-z]{2}|(^|\.)(wikipedia\.org|wikidata\.org|doi\.org|arxiv\.org|nature\.com|science\.org|w3\.org|ietf\.org|rfc-editor\.org|who\.int|europa\.eu|oecd\.org|worldbank\.org|developer\.mozilla\.org|pubmed\.ncbi\.nlm\.nih\.gov|scholar\.google\.com|statista\.com|reuters\.com|apnews\.com))$/i;
const QUESTION = /\?\s*$|^(what|how|why|when|where|who|whom|which|can|could|does|do|did|is|are|was|should|will|would|apa|bagaimana|mengapa|kenapa|kapan|siapa|berapa|di mana|dimana)\b/i;
// (a number worth citing: an amount, a share, a count, a year; not a lone digit, which is usually a list's numbering)
const STAT = /(?:[$€£¥₹]\s?)?\b\d+(?:[.,]\d+)*(?:\s?(?:%|percent|per cent|k\b|m\b|bn\b|million|billion|thousand|×))?/gi;
const isStat = (s: string) => /[$€£¥₹%×.,]|[a-z]/i.test(s) || Number(s) >= 10;
const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|ico|pdf|zip|gz|xml|txt|css|js|mjs|json|mp4|webm|mp3|wav|woff2?|ttf|otf)$/i;

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

function syllables(word: string): number {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (w.match(/[aeiouy]{1,2}/g) ?? []).length);
}

/** Finds a bot check served instead of the page. */
export function isChallenge(html: string, title = ''): boolean {
  if (/^(just a moment|attention required|access denied|please wait|checking your browser|verify(ing)? (that )?you are (a )?human|security check|one more step|ddos-guard|are you a robot)/i.test(title.trim())) return true;
  return /cf-chl-|challenge-platform|_cf_chl_opt|captcha-delivery\.com|px-captcha|\/cdn-cgi\/challenge/i.test(html) && words(text(removeBlocks(html, ['script', 'style']))).length < 120;
}

/** Reads one page for the audit. */
export function readPage(html: string, url: string, response: { status: number; ms?: number; headers?: Headers }): PageFacts {
  const info = readHtml(html, url);
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const headEnd = clean.search(/<\/head>/i);
  const head = headEnd >= 0 ? clean.slice(0, headEnd) : clean;
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(clean)?.[1] ?? (headEnd >= 0 ? clean.slice(headEnd) : clean);
  const metas = tags(head, 'meta');
  const meta = (key: string) => metas.find((m) => (m.name ?? m.property ?? '').toLowerCase() === key)?.content?.trim() || undefined;
  const headers = response.headers;
  const host = (() => {
    try {
      return bare(new URL(url).hostname);
    } catch {
      return '';
    }
  })();

  // the text, as a reader without JavaScript gets it
  const visible = text(removeBlocks(body, ['script', 'style', 'noscript', 'template', 'svg']));
  const bodyWords = words(visible).length;
  const main = mainContent(clean);
  const md = info.markdown.replace(/```[\s\S]*?```/g, ' ');
  const plain = (s: string) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`([^`]*)`/g, '$1');
  const blocks = md
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const heading = /^(#{1,6}) (.*)$/.exec(b);
      if (heading) return { kind: 'heading' as const, level: (heading[1] ?? '').length, text: plain(heading[2] ?? '') };
      if (b.split('\n').every((l) => /^- /.test(l))) return { kind: 'list' as const, items: b.split('\n').length, text: plain(b) };
      if (/^-{3,}$/.test(b)) return { kind: 'rule' as const, text: '' };
      return { kind: 'paragraph' as const, text: plain(b) };
    });
  const allText = blocks.map((b) => b.text).join('\n');
  const mainWords = words(allText).length;

  // sections, questions and answers
  let answerReady = 0;
  blocks.forEach((b, i) => {
    if (b.kind !== 'heading' || b.level < 2 || b.level > 4) return;
    const next = blocks[i + 1];
    if (!next) return;
    const n = words(next.text).length;
    if ((next.kind === 'paragraph' && n >= 20 && n <= 110) || (next.kind === 'list' && next.items >= 2)) answerReady++;
  });
  // (the opening paragraph: the first with a sentence's worth of words, so an eyebrow or tagline above it doesn't count)
  const leadBlock = blocks.find((b) => b.kind === 'paragraph' && words(b.text).length >= 10) ?? blocks.find((b) => b.kind === 'paragraph' && words(b.text).length >= 5);
  const sectionHeadings = info.headings.filter((h) => h.level >= 2 && h.level <= 4);
  let skips = 0;
  info.headings.forEach((h, i) => {
    const prev = info.headings[i - 1];
    if (prev && h.level > prev.level + 1) skips++;
  });

  // readability: Flesch reading ease in English, sentence length in any language
  const paragraphs = blocks.filter((b) => b.kind === 'paragraph' || b.kind === 'list').map((b) => b.text.replace(/^- /gm, ''));
  let sentenceCount = 0;
  let paragraphWords = 0;
  let syllableCount = 0;
  for (const p of paragraphs) {
    for (const line of p.split('\n')) {
      const ws = words(line);
      if (!ws.length) continue;
      paragraphWords += ws.length;
      sentenceCount += line.split(/(?<=[.!?…。！？])\s+/).filter((s) => words(s).length > 0).length;
      for (const w of ws) syllableCount += syllables(w);
    }
  }
  const english = /^en\b/i.test(info.language ?? '') || (!info.language && /^[\x00-\x7f’“”–—…]*$/.test(allText.slice(0, 2000)));
  const avgSentence = sentenceCount ? paragraphWords / sentenceCount : undefined;
  const readingEase = english && paragraphWords >= 60 && sentenceCount
    ? Math.max(0, Math.min(100, 206.835 - 1.015 * (paragraphWords / sentenceCount) - 84.6 * (syllableCount / paragraphWords)))
    : undefined;

  // links: sources cited in the content, and where the page leads
  const anchors = [...body.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/gi)].map((m) => ({ href: attributes(`<a ${m[1] ?? ''}>`).href ?? '', label: text(m[2] ?? '') }));
  const mainAnchors = tags(main, 'a').map((a) => a.href ?? '');
  const sourceHosts = new Set<string>();
  let authoritative = 0;
  for (const href of mainAnchors) {
    if (!/^https?:\/\//i.test(href)) continue;
    let h: string;
    try {
      h = bare(new URL(href).hostname);
    } catch {
      continue;
    }
    if (h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`) || SOCIAL.test(h) || sourceHosts.has(h)) continue;
    sourceHosts.add(h);
    if (AUTHORITY.test(h)) authoritative++;
  }
  const internal = new Set<string>();
  const self = url.replace(/[#?].*$/, '').replace(/\/$/, '');
  for (const { href } of anchors) {
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(href)) continue;
    try {
      const u = new URL(href, url);
      if (!/^https?:$/.test(u.protocol) || bare(u.hostname) !== host || ASSET.test(u.pathname)) continue;
      u.hash = '';
      const key = u.href.replace(/\/$/, '');
      if (key !== self) internal.add(u.href);
    } catch {}
  }
  const linkText = anchors.map((a) => `${a.href} ${a.label}`).join('\n');

  const images = tags(removeBlocks(body, ['noscript']), 'img').filter((a) => !(Number(a.width) > 0 && Number(a.width) <= 2) && !(Number(a.height) > 0 && Number(a.height) <= 2));
  const scripts = (clean.match(/<script\b(?![^>]*application\/ld\+json)/gi) ?? []).length;
  const emptyMount = /<div\b[^>]*\bid\s*=\s*["']?(root|app|__next|__nuxt|svelte|q-app|main-app)["']?[^>]*>\s*<\/div>/i.test(body);
  const xRobots = headers?.get('x-robots-tag') ?? '';
  const quotedSpans = [...allText.matchAll(/[“"]([^”"]{20,400})[”"]/g)].filter((m) => words(m[1] ?? '').length >= 5).length;

  return {
    url,
    status: response.status,
    ...(response.ms !== undefined ? { ms: response.ms } : {}),
    bytes: new TextEncoder().encode(html).length,
    info,
    hsts: Boolean(headers?.get('strict-transport-security')),
    ...(headers?.get('last-modified') ? { lastModified: headers.get('last-modified') as string } : {}),
    ...(info.noindex ? { noindex: 'meta' as const } : /\b(noindex|none)\b/i.test(xRobots) ? { noindex: 'header' as const } : {}),
    challenge: isChallenge(html, info.title),
    viewport: /width\s*=/i.test(meta('viewport') ?? ''),
    og: { title: Boolean(meta('og:title')), description: Boolean(meta('og:description')), image: Boolean(meta('og:image')), ...(meta('og:site_name') ? { siteName: meta('og:site_name') as string } : {}) },
    twitterCard: Boolean(meta('twitter:card')),
    ...(meta('author') ? { author: meta('author') as string } : {}),
    h1: (body.match(/<h1\b/gi) ?? []).length,
    skips,
    questions: sectionHeadings.filter((h) => QUESTION.test(h.text)).map((h) => h.text),
    sections: sectionHeadings.length,
    answerReady,
    ...(leadBlock ? { lead: words(leadBlock.text).length } : {}),
    lists: blocks.filter((b) => b.kind === 'list').length,
    tables: (main.match(/<table\b/gi) ?? []).length,
    quotes: (main.match(/<(blockquote|q)\b/gi) ?? []).length + quotedSpans,
    words: mainWords,
    bodyWords,
    ...(readingEase !== undefined ? { readingEase } : {}),
    ...(avgSentence !== undefined ? { avgSentence } : {}),
    stats: new Set((allText.replace(/©\s*\d{4}/g, ' ').match(STAT) ?? []).map((s) => s.toLowerCase().trim()).filter(isStat)).size,
    sources: { count: sourceHosts.size, authoritative },
    internal: [...internal],
    trust: {
      about: /about|\/team\b|\/company\b|\/who-we-are|tentang|ueber-uns|über-uns|a-propos|quienes-somos|\/story\b/i.test(linkText),
      contact: /contact|kontak|kontakt|impressum|imprint|get-in-touch|mailto:/i.test(linkText),
      privacy: /privacy|privasi|datenschutz|\/legal\b|\/terms\b/i.test(linkText),
    },
    images: images.length,
    imagesWithAlt: images.filter((a) => 'alt' in a).length,
    textRatio: html.length ? (new TextEncoder().encode(visible).length / new TextEncoder().encode(html).length) * 100 : 0,
    shell: mainWords < 50 && scripts > 0 && (emptyMount || bodyWords < 20),
  };
}

// ─── JSON-LD, as an entity graph ─────────────────────────────────────────────

type Node = Record<string, unknown>;
const OWNER_TYPES = new Set(['Person', 'Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'OnlineStore', 'NGO', 'EducationalOrganization', 'NewsMediaOrganization', 'GovernmentOrganization', 'ResearchOrganization', 'SportsOrganization', 'MedicalOrganization', 'Store', 'Restaurant', 'ProfessionalService', 'Brand']);
const typesOf = (n: Node) => (Array.isArray(n['@type']) ? n['@type'] : [n['@type']]).filter((t): t is string => typeof t === 'string').map((t) => t.replace(/^(https?:\/\/)?schema\.org\//, ''));
const str = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : undefined);

/** Every typed node in some JSON-LD, nested ones too, merged by @id. */
export function graphNodes(jsonLd: unknown[]): Node[] {
  const byId = new Map<string, Node>();
  const out: Node[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const node = value as Node;
    if (node['@type'] !== undefined) {
      const id = typeof node['@id'] === 'string' ? node['@id'] : undefined;
      const known = id ? byId.get(id) : undefined;
      if (known) Object.assign(known, { ...node, ...known });
      else {
        const copy = { ...node };
        if (id) byId.set(id, copy);
        out.push(copy);
      }
    }
    for (const [k, v] of Object.entries(node)) if (k !== '@context' && v && typeof v === 'object') visit(v);
  };
  jsonLd.forEach(visit);
  return out;
}

function dangling(jsonLd: unknown[]): string[] {
  const defined = new Set<string>();
  const used = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const record = node as Node;
    const id = record['@id'];
    if (typeof id === 'string') (Object.keys(record).length === 1 ? used : defined).add(id);
    for (const [k, v] of Object.entries(record)) if (k !== '@context' && v && typeof v === 'object') visit(v);
  };
  jsonLd.forEach(visit);
  return [...used].filter((id) => !defined.has(id));
}

// ─── the facts check.ts gathers ──────────────────────────────────────────────

export interface SiteFacts {
  home: PageFacts;
  robots: { found: boolean; parsed?: Robots };
  llms: { found: boolean; html: boolean; title: boolean; summary: boolean; links: number; bytes: number };
  llmsFull: { found: boolean; bytes: number };
  /** The home page's Markdown copy (its URL with .md added, or the one it links to), when it was looked for. */
  markdown?: { found: boolean; bytes: number };
  sitemap: { found: boolean; url?: string; urls: number; inRobots: boolean; newest?: string; homeLastmod?: string };
  /** Asked as AI crawlers: what the server answered. */
  probes: { token: string; status?: number; result: 'ok' | 'blocked' | 'challenge' | 'error' }[];
  /** Other pages of the site, read the same way. */
  sample: PageFacts[];
  /** When the check ran (ms since 1970). */
  now: number;
}

/** More crawlers for the access table, beyond the ones Kutip's robots.txt names. */
const MORE_CRAWLERS: readonly Crawler[] = [
  { token: 'Applebot', owner: 'Apple (Siri, Spotlight)', use: 'search' },
  { token: 'DuckAssistBot', owner: 'DuckDuckGo', use: 'answers' },
  { token: 'Meta-ExternalAgent', owner: 'Meta', use: 'training' },
  { token: 'CCBot', owner: 'Common Crawl', use: 'training' },
];
export const ALL_CRAWLERS: readonly Crawler[] = [...CRAWLERS, ...MORE_CRAWLERS.filter((m) => !CRAWLERS.some((c) => c.token.toLowerCase() === m.token.toLowerCase()))];

// ─── scoring ─────────────────────────────────────────────────────────────────

/** A piecewise-linear score: the points are [value, score], in order of value. */
export function curve(x: number, points: readonly (readonly [number, number])[]): number {
  if (!Number.isFinite(x) || points.length === 0) return 0;
  const first = points[0] as readonly [number, number];
  if (x <= first[0]) return first[1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i] as readonly [number, number];
    const [x0, y0] = points[i - 1] as readonly [number, number];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1);
  }
  return (points.at(-1) as readonly [number, number])[1];
}

const statusOf = (score: number, weight: number): Status => (weight === 0 ? 'info' : score >= 0.85 ? 'pass' : score >= 0.45 ? 'warn' : 'fail');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));
const EFFORT_COST: Record<Effort, number> = { kutip: 1, quick: 1, content: 2, dev: 3 };

/** One cap: when this signal scores below `below`, these pillars can score no more than this. */
const GATES: { signal: string; below: number; caps: Partial<Record<Pillar, number>>; reason: string }[] = [
  { signal: 'status', below: 0.5, caps: { seo: 15, aeo: 15, geo: 15, aio: 15 }, reason: 'the page doesn’t answer 200' },
  { signal: 'indexable', below: 0.5, caps: { seo: 20, aeo: 30, geo: 50 }, reason: 'the page says noindex' },
  { signal: 'ai-robots', below: 0.2, caps: { geo: 25 }, reason: 'robots.txt keeps the AI answer crawlers out' },
  { signal: 'ai-firewall', below: 0.2, caps: { geo: 35 }, reason: 'the server turns AI crawlers away' },
  { signal: 'no-js', below: 0.3, caps: { geo: 35, aeo: 40 }, reason: 'the text only appears with JavaScript' },
];

function scoreSignals(signals: Signal[], override?: ReadonlyMap<string, number>) {
  const value = (s: Signal) => override?.get(s.id) ?? s.score;
  const pillars = PILLARS.map((p) => {
    const mine = signals.filter((s) => s.pillar === p.id && s.weight > 0);
    const total = mine.reduce((sum, s) => sum + s.weight, 0);
    const raw = total ? (100 * mine.reduce((sum, s) => sum + s.weight * value(s), 0)) / total : 0;
    let cap: { at: number; reason: string } | undefined;
    for (const gate of GATES) {
      const at = gate.caps[p.id];
      const signal = signals.find((s) => s.id === gate.signal);
      if (at === undefined || !signal || signal.weight === 0 || value(signal) >= gate.below) continue;
      if (!cap || at < cap.at) cap = { at, reason: gate.reason };
    }
    return { id: p.id, raw, score: cap ? Math.min(raw, cap.at) : raw, ...(cap && raw > cap.at ? { cap } : {}) };
  });
  return { pillars, overall: pillars.reduce((sum, p) => sum + p.score, 0) / pillars.length };
}

/**
 * The scores again with some signals fixed (scored 1), for a what-if: tick
 * the fixes you'll make and see where they'd take you. Caps lift as their
 * signals are fixed, just as in the audit itself.
 */
export function rescore(signals: readonly Signal[], fixed: Iterable<string>): { score: number; pillars: Record<Pillar, number> } {
  const scored = scoreSignals([...signals], new Map([...fixed].map((id) => [id, 1])));
  return {
    score: Math.round(scored.overall),
    pillars: Object.fromEntries(scored.pillars.map((p) => [p.id, Math.round(p.score)])) as Record<Pillar, number>,
  };
}

export function gradeOf(score: number): Audit['grade'] {
  return score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 45 ? 'D' : 'F';
}

function pageRow(p: PageFacts, origin: string): PageRow {
  const checks = {
    reachable: p.status >= 200 && p.status < 300 && !p.challenge,
    indexable: !p.noindex,
    title: Boolean(p.info.title),
    description: Boolean(p.info.description),
    canonical: (() => {
      if (!p.info.canonical) return false;
      try {
        return new URL(p.info.canonical, p.url).origin === origin;
      } catch {
        return false;
      }
    })(),
    jsonLd: p.info.jsonLd.length > 0,
    h1: p.h1 === 1,
  };
  const values = Object.values(checks);
  let path = p.url;
  try {
    const u = new URL(p.url);
    path = u.pathname + u.search;
  } catch {}
  return { url: p.url, path, status: p.status, ...(p.info.title ? { title: p.info.title } : {}), words: p.words, checks, score: Math.round((100 * values.filter(Boolean).length) / values.length) };
}

/** Scores a site from its facts. */
export function audit(facts: SiteFacts): Audit {
  const h = facts.home;
  const info = h.info;
  const origin = (() => {
    try {
      return new URL(h.url).origin;
    } catch {
      return '';
    }
  })();
  const signals: Signal[] = [];
  const add = (s: Omit<Signal, 'status' | 'score'> & { score: number; status?: Status }) => {
    const score = Math.max(0, Math.min(1, s.score));
    signals.push({ ...s, score: round(score, 3), status: s.status ?? statusOf(score, s.weight) });
  };
  const nodes = graphNodes(info.jsonLd);
  const types = new Set(nodes.flatMap(typesOf));
  const owner = nodes.find((n) => typesOf(n).some((t) => OWNER_TYPES.has(t)));
  const website = nodes.find((n) => typesOf(n).includes('WebSite'));
  const answerCrawlers = ALL_CRAWLERS.filter((c) => c.use === 'answers');
  const path = (() => {
    try {
      return new URL(h.url).pathname;
    } catch {
      return '/';
    }
  })();
  const robotsAllows = (token: string) => (facts.robots.parsed ? isAllowed(facts.robots.parsed, token, path) : true);
  const sample = facts.sample;

  // ── SEO: can search engines crawl, index and show it?
  add({
    id: 'status', pillar: 'seo', label: 'Answers 200', weight: 6, effort: 'dev',
    score: h.status >= 200 && h.status < 300 ? 1 : 0,
    value: `HTTP ${h.status}`,
    why: 'A page that doesn’t answer 200 isn’t indexed, quoted or cited.',
    ...(h.status >= 200 && h.status < 300 ? {} : { fix: `The page answers HTTP ${h.status}. Make it answer 200.` }),
  });
  add({
    id: 'indexable', pillar: 'seo', label: 'Indexable', weight: 8, effort: 'quick',
    score: h.noindex ? 0 : 1,
    value: h.noindex ? `noindex (${h.noindex === 'header' ? 'X-Robots-Tag header' : 'robots meta tag'})` : 'yes',
    why: 'noindex keeps a page out of search, and out of the AI answers built on search.',
    ...(h.noindex ? { fix: `Remove noindex from the ${h.noindex === 'header' ? 'X-Robots-Tag header' : 'robots meta tag'}.` } : {}),
  });
  const https = h.url.startsWith('https:');
  add({
    id: 'https', pillar: 'seo', label: 'HTTPS', weight: 4, effort: 'quick',
    score: https ? (h.hsts ? 1 : 0.85) : 0,
    value: https ? (h.hsts ? 'HTTPS, with HSTS' : 'HTTPS') : 'plain HTTP',
    why: 'Search engines prefer secure pages, and browsers warn people away from insecure ones.',
    ...(!https ? { fix: 'Serve the site over HTTPS and redirect HTTP to it.' } : !h.hsts ? { fix: 'Add a Strict-Transport-Security header, so every visit stays on HTTPS.' } : {}),
  });
  {
    const n = info.title?.length ?? 0;
    add({
      id: 'title', pillar: 'seo', label: 'Title', weight: 6, effort: 'quick',
      score: n === 0 ? 0 : curve(n, [[1, 0.25], [15, 0.5], [30, 1], [60, 1], [70, 0.75], [90, 0.45], [140, 0.3]]),
      value: n ? plural(n, 'character') : 'none',
      why: 'The title is the headline in search results, and often the name of the source an AI cites.',
      ...(n === 0 ? { fix: 'Add a <title>: what the page is, and whose.' } : n < 30 ? { fix: `Lengthen the title to 30–60 characters (it has ${n}): what the page is, and whose.` } : n > 60 ? { fix: `Shorten the title to 60 characters or fewer (it has ${n}); search cuts off the rest.` } : {}),
      metric: { value: n, unit: 'characters', target: [30, 60], domain: [0, 100], source: 'about 600 pixels show in search results' },
    });
  }
  {
    const n = info.description?.length ?? 0;
    add({
      id: 'description', pillar: 'seo', label: 'Meta description', weight: 5, effort: 'quick',
      score: n === 0 ? 0 : curve(n, [[1, 0.3], [50, 0.6], [70, 1], [160, 1], [200, 0.7], [320, 0.4]]),
      value: n ? plural(n, 'character') : 'none',
      why: 'Search shows it under the title, and AI engines read it as the page’s own summary.',
      ...(n === 0 ? { fix: 'Add a meta description: a sentence or two (70–160 characters) on who or what this is.' } : n < 70 ? { fix: `Lengthen the meta description to 70–160 characters (it has ${n}).` } : n > 160 ? { fix: `Shorten the meta description to 160 characters or fewer (it has ${n}).` } : {}),
      metric: { value: n, unit: 'characters', target: [70, 160], domain: [0, 300], source: 'about 920 pixels show in search results' },
    });
  }
  {
    let score = 0.2;
    let value = 'none';
    let fix: string | undefined = 'Add <link rel="canonical"> with the page’s own address.';
    if (info.canonical) {
      try {
        const c = new URL(info.canonical, h.url);
        const norm = (u: URL) => `${u.origin}${u.pathname.replace(/\/$/, '')}`;
        if (c.origin !== origin) [score, value, fix] = [0.3, `another site (${c.host})`, `The canonical URL points to another site (${c.host}). Point it at this page.`];
        else if (norm(c) !== norm(new URL(h.url))) [score, value, fix] = [0.6, `another page (${c.pathname})`, `The canonical URL points to ${c.pathname}, not this page. Make sure that's meant.`];
        else [score, value, fix] = [1, 'this page', undefined];
      } catch {
        [score, value, fix] = [0.2, 'not a valid URL', `The canonical URL isn’t valid (${info.canonical}).`];
      }
    }
    add({ id: 'canonical', pillar: 'seo', label: 'Canonical URL', weight: 4, effort: 'quick', score, value, why: 'It tells search which address is the real one, so links and rankings aren’t split between copies.', ...(fix ? { fix } : {}) });
  }
  add({
    id: 'h1', pillar: 'seo', label: 'One H1', weight: 4, effort: 'quick',
    score: h.h1 === 1 ? 1 : h.h1 === 0 ? 0.2 : 0.6,
    value: plural(h.h1, 'H1'),
    why: 'One main heading says what the page is about, to search and to an AI skimming the outline.',
    ...(h.h1 === 0 ? { fix: 'Add one <h1> that says what the page is.' } : h.h1 > 1 ? { fix: `Keep one <h1> (there are ${h.h1}); make the others <h2>.` } : {}),
  });
  add({
    id: 'heading-order', pillar: 'seo', label: 'Heading order', weight: info.headings.length >= 2 ? 2 : 0, effort: 'quick',
    score: h.skips === 0 ? 1 : h.skips === 1 ? 0.7 : 0.4,
    value: info.headings.length < 2 ? 'too few headings to judge' : h.skips ? `skips a level ${plural(h.skips, 'time')}` : 'in order',
    why: 'Headings in order (h2 under h1, h3 under h2) make an outline machines can follow.',
    ...(h.skips ? { fix: 'Don’t skip heading levels (an h2 straight to an h4): use them in order.' } : {}),
  });
  add({
    id: 'viewport', pillar: 'seo', label: 'Mobile viewport', weight: 4, effort: 'quick',
    score: h.viewport ? 1 : 0,
    value: h.viewport ? 'set' : 'missing',
    why: 'Search indexes the mobile version of a page first.',
    ...(h.viewport ? {} : { fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' }),
  });
  add({
    id: 'lang', pillar: 'seo', label: 'Language', weight: 2, effort: 'quick',
    score: info.language ? 1 : 0,
    value: info.language ?? 'not set',
    why: 'The language tells search and AI engines who to show the page to.',
    ...(info.language ? {} : { fix: 'Set the page’s language: <html lang="en">.' }),
  });
  {
    const og = [h.og.title, h.og.description, h.og.image].filter(Boolean).length;
    const missing = [!h.og.title && 'og:title', !h.og.description && 'og:description', !h.og.image && 'og:image', !h.twitterCard && 'twitter:card'].filter((x): x is string => Boolean(x));
    add({
      id: 'social', pillar: 'seo', label: 'Share preview', weight: 3, effort: 'quick',
      score: (og / 3) * 0.85 + (h.twitterCard ? 0.15 : 0),
      value: missing.length ? `missing ${list(missing)}` : 'Open Graph and Twitter card',
      why: 'The title, text and picture shown when the page is shared, and a second summary for machines.',
      ...(missing.length ? { fix: `Add ${list(missing)}.` } : {}),
    });
  }
  if (h.images > 0) {
    const share = (100 * h.imagesWithAlt) / h.images;
    add({
      id: 'alt', pillar: 'seo', label: 'Image alt text', weight: 3, effort: 'content',
      score: curve(share / 100, [[0, 0], [0.5, 0.4], [0.9, 0.9], [1, 1]]),
      value: `${h.imagesWithAlt} of ${plural(h.images, 'image')}`,
      why: 'Alt text is how search and AI engines know what a picture shows.',
      ...(h.imagesWithAlt < h.images ? { fix: `Describe ${plural(h.images - h.imagesWithAlt, 'image')} with alt text (alt="" for decoration).` } : {}),
      metric: { value: round(share), unit: '%', target: [100, 100], domain: [0, 100] },
    });
  } else add({ id: 'alt', pillar: 'seo', label: 'Image alt text', weight: 0, effort: 'content', score: 1, value: 'no images', why: 'Alt text is how search and AI engines know what a picture shows.' });
  {
    const s = facts.sitemap;
    add({
      id: 'sitemap', pillar: 'seo', label: 'Sitemap', weight: 5, effort: 'kutip',
      score: !s.found ? 0 : s.urls === 0 ? 0.3 : s.inRobots ? 1 : 0.8,
      value: !s.found ? 'not found' : `${plural(s.urls, 'page')}${s.inRobots ? '' : ', not in robots.txt'}`,
      why: 'A sitemap is how crawlers find every page, and learn when each one changed.',
      ...(!s.found ? { fix: 'Add /sitemap.xml and point to it from robots.txt.' } : s.urls === 0 ? { fix: 'The sitemap lists no pages.' } : !s.inRobots ? { fix: `Add "Sitemap: ${s.url}" to robots.txt.` } : {}),
    });
  }
  {
    const search = ['Googlebot', 'Bingbot'].filter((t) => !robotsAllows(t));
    add({
      id: 'robots', pillar: 'seo', label: 'robots.txt', weight: 3, effort: 'kutip',
      score: !facts.robots.found ? 0.5 : search.length ? 0 : 1,
      value: !facts.robots.found ? 'not found' : search.length ? `keeps out ${list(search)}` : 'lets search in',
      why: 'robots.txt says who may crawl, and where the sitemap is.',
      ...(!facts.robots.found ? { fix: 'Add /robots.txt with a "Sitemap:" line.' } : search.length ? { fix: `robots.txt keeps out ${list(search)}. Let ${search.length === 1 ? 'it' : 'them'} in.` } : {}),
    });
  }
  if (h.ms !== undefined) {
    const ms = Math.round(h.ms);
    add({
      id: 'speed', pillar: 'seo', label: 'Response time', weight: 3, effort: 'dev',
      score: curve(ms, [[0, 1], [800, 1], [1800, 0.55], [4000, 0.15], [8000, 0]]),
      value: ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`,
      why: 'Slow pages are crawled less, and AI engines fetching live give up on them.',
      ...(ms > 800 ? { fix: `The page took ${(ms / 1000).toFixed(1)} s to arrive. Aim for under 0.8 s: cache the HTML at a CDN, or render it ahead of time.` } : {}),
      metric: { value: ms, unit: 'ms', target: [0, 800], domain: [0, 4000], source: 'web.dev: server response under 0.8 s is good' },
    });
  }
  {
    const kb = h.bytes / 1024;
    add({
      id: 'weight', pillar: 'seo', label: 'HTML size', weight: 2, effort: 'dev',
      score: curve(kb, [[0, 1], [100, 1], [300, 0.75], [1000, 0.35], [3000, 0.1]]),
      value: kb < 1024 ? `${round(kb, kb < 10 ? 1 : 0)} KB` : `${round(kb / 1024, 1)} MB`,
      why: 'AI crawlers read a limited amount of each page; heavy HTML buries the text.',
      ...(kb > 100 ? { fix: `The HTML is ${round(kb)} KB. Move inline scripts, styles and data out of it.` } : {}),
      metric: { value: round(kb), unit: 'KB', target: [0, 100], domain: [0, 600] },
    });
  }
  {
    const n = h.internal.length;
    add({
      id: 'internal-links', pillar: 'seo', label: 'Internal links', weight: 2, effort: 'content',
      score: curve(n, [[0, 0], [1, 0.3], [5, 0.8], [10, 1]]),
      value: plural(n, 'page') + ' linked',
      why: 'Links between pages are how crawlers find them, and how they tell what matters.',
      ...(n < 5 ? { fix: `Link to more of your pages from this one (it links to ${n}).` } : {}),
      metric: { value: n, unit: 'links', target: [10, 100], domain: [0, 40] },
    });
  }
  if (sample.length) {
    const rows = sample.map((p) => pageRow(p, origin));
    const avg = rows.reduce((sum, r) => sum + r.score, 0) / rows.length / 100;
    const weak = rows.filter((r) => r.score < 85);
    add({
      id: 'site-pages', pillar: 'seo', label: 'Other pages', weight: 4, effort: 'quick',
      score: curve(avg, [[0, 0], [0.5, 0.3], [0.85, 0.85], [1, 1]]),
      value: `${rows.length - weak.length} of ${plural(rows.length, 'page')} complete`,
      why: 'The home page isn’t the whole site: answer engines cite whichever page answers best.',
      ...(weak.length ? { fix: `Some pages are missing basics (title, description, canonical, JSON-LD or one H1): ${weak.slice(0, 3).map((r) => r.path).join(', ')}.` } : {}),
    });
    const titles = [h, ...sample].filter((p) => p.status < 300).map((p) => p.info.title?.trim().toLowerCase()).filter((t): t is string => Boolean(t));
    const unique = new Set(titles).size;
    add({
      id: 'unique-titles', pillar: 'seo', label: 'Unique titles', weight: titles.length >= 2 ? 2 : 0, effort: 'quick',
      score: titles.length ? unique / titles.length : 1,
      value: `${unique} of ${titles.length} different`,
      why: 'Pages with the same title compete with each other, and look like one page to a machine.',
      ...(unique < titles.length ? { fix: 'Give every page its own title.' } : {}),
    });
  } else add({ id: 'site-pages', pillar: 'seo', label: 'Other pages', weight: 0, effort: 'quick', score: 1, value: 'none found to sample', why: 'The home page isn’t the whole site: answer engines cite whichever page answers best.' });

  // ── AEO: can an answer be lifted straight off the page?
  add({
    id: 'questions', pillar: 'aeo', label: 'Questions as headings', weight: 4, effort: 'content',
    score: curve(h.questions.length, [[0, 0.15], [1, 0.55], [2, 0.75], [4, 1]]),
    value: h.sections ? `${h.questions.length} of ${plural(h.sections, 'heading')}` : 'no section headings',
    why: 'People ask questions; a heading in their words is what answer engines match an answer to.',
    ...(h.questions.length < 2 ? { fix: 'Phrase some headings the way people ask ("How does it work?", "What does it cost?") and answer each right under it.' } : {}),
    metric: { value: h.questions.length, unit: 'questions', target: [4, 20], domain: [0, 10] },
  });
  add({
    id: 'answers', pillar: 'aeo', label: 'Answer-ready sections', weight: 5, effort: 'content',
    score: curve(h.answerReady, [[0, 0.1], [1, 0.5], [3, 0.85], [5, 1]]),
    value: h.sections ? `${h.answerReady} of ${plural(h.sections, 'section')}` : 'no sections',
    why: 'Answer engines quote a short, complete answer that comes straight after the heading it answers.',
    ...(h.answerReady < 3 ? { fix: 'Under each heading, answer it first in 40–60 words (or a short list), then go into detail.' } : {}),
    metric: { value: h.answerReady, unit: 'sections', target: [5, 30], domain: [0, 10] },
  });
  {
    const has = ['FAQPage', 'QAPage', 'HowTo'].filter((t) => types.has(t));
    add({
      id: 'faq-schema', pillar: 'aeo', label: 'FAQ or HowTo markup', weight: 3, effort: 'kutip',
      score: has.length ? 1 : 0.45,
      value: has.length ? list(has) : 'none',
      why: 'Questions and answers marked up as FAQPage are easy for any engine to pick up word for word.',
      ...(has.length ? {} : { fix: h.questions.length ? `You have ${plural(h.questions.length, 'question')} as headings: mark them up as a FAQPage.` : 'Add a few common questions with short answers, marked up as a FAQPage.' }),
    });
  }
  {
    const n = h.lead ?? 0;
    add({
      id: 'lead', pillar: 'aeo', label: 'Summary up top', weight: 4, effort: 'content',
      score: h.lead === undefined ? 0.1 : curve(n, [[0, 0.1], [8, 0.35], [15, 0.9], [25, 1], [60, 1], [90, 0.7], [150, 0.45]]),
      value: h.lead === undefined ? 'no opening paragraph' : `${plural(n, 'word')} in the first paragraph`,
      why: 'The opening lines are the ones most likely to be quoted as the answer to “what is this?”.',
      ...(n < 15 || n > 60 ? { fix: 'Open with one or two sentences (15–60 words) that say plainly what this is and who it’s for.' } : {}),
      metric: { value: n, unit: 'words', target: [15, 60], domain: [0, 150] },
    });
  }
  {
    const n = h.lists + h.tables;
    add({
      id: 'structure', pillar: 'aeo', label: 'Lists and tables', weight: 3, effort: 'content',
      score: curve(n, [[0, 0.2], [1, 0.7], [3, 1]]),
      value: `${plural(h.lists, 'list')}, ${plural(h.tables, 'table')}`,
      why: 'Steps, options and comparisons in lists and tables are lifted into answers as they are.',
      ...(n < 2 ? { fix: 'Put steps, features or comparisons in lists and tables instead of long paragraphs.' } : {}),
    });
  }
  if (h.readingEase !== undefined) {
    const ease = round(h.readingEase);
    add({
      id: 'readability', pillar: 'aeo', label: 'Readability', weight: 3, effort: 'content',
      score: curve(ease, [[0, 0.2], [30, 0.45], [50, 0.85], [60, 1], [80, 1], [100, 0.85]]),
      value: `${ease} reading ease (${ease >= 80 ? 'very easy' : ease >= 60 ? 'plain English' : ease >= 50 ? 'fairly hard' : ease >= 30 ? 'hard' : 'very hard'})`,
      why: 'Plain sentences are easier for a model to quote correctly, and for people to trust.',
      ...(ease < 50 ? { fix: 'Use shorter sentences and everyday words: aim for a reading ease of 60 or more.' } : {}),
      metric: { value: ease, unit: 'Flesch', target: [60, 80], domain: [0, 100], source: 'Flesch reading ease: 60–80 is plain English' },
    });
  } else if (h.avgSentence !== undefined && h.words >= 60) {
    const avg = round(h.avgSentence, 1);
    add({
      id: 'readability', pillar: 'aeo', label: 'Readability', weight: 3, effort: 'content',
      score: curve(avg, [[0, 0.6], [8, 1], [20, 1], [28, 0.6], [40, 0.3]]),
      value: `${avg} words a sentence`,
      why: 'Plain sentences are easier for a model to quote correctly, and for people to trust.',
      ...(avg > 20 ? { fix: 'Use shorter sentences: 20 words or fewer on average.' } : {}),
      metric: { value: avg, unit: 'words a sentence', target: [8, 20], domain: [0, 40] },
    });
  } else add({ id: 'readability', pillar: 'aeo', label: 'Readability', weight: 0, effort: 'content', score: 1, value: 'too little text to judge', why: 'Plain sentences are easier for a model to quote correctly, and for people to trust.' });

  // ── GEO: can AI engines reach it, read it, and find something to cite?
  {
    const kept = answerCrawlers.filter((c) => !robotsAllows(c.token));
    const training = ALL_CRAWLERS.filter((c) => c.use === 'training' && !robotsAllows(c.token));
    add({
      id: 'ai-robots', pillar: 'geo', label: 'AI crawlers allowed', weight: 10, effort: 'kutip',
      score: (answerCrawlers.length - kept.length) / answerCrawlers.length,
      value: kept.length ? `keeps out ${plural(kept.length, 'AI answer crawler')}` : `lets in all ${answerCrawlers.length} AI answer crawlers${training.length ? ` (keeps out ${plural(training.length, 'training crawler')})` : ''}`,
      why: 'An AI engine can only cite a page its crawler may read.',
      ...(kept.length ? { fix: `robots.txt keeps out ${list(kept.map((c) => c.token))}, which ${kept.length === 1 ? 'answers' : 'answer'} questions. Allow ${kept.length === 1 ? 'it' : 'them'}, or ${kept.length === 1 ? 'it' : 'they'} can’t cite you.` } : {}),
    });
  }
  {
    // (a request that failed outright says nothing about the server's rules)
    const asked = facts.probes.filter((p) => p.result !== 'error');
    const ok = asked.filter((p) => p.result === 'ok');
    const turned = asked.filter((p) => p.result === 'blocked' || p.result === 'challenge');
    const usable = asked.length > 0 && !h.challenge && h.status < 400;
    add({
      id: 'ai-firewall', pillar: 'geo', label: 'Server lets AI in', weight: usable ? 6 : 0, effort: 'quick',
      score: usable ? ok.length / asked.length : 1,
      value: !asked.length ? 'not tested' : !usable ? 'can’t tell (the server turned our checker away too)' : turned.length ? `turned away ${list(turned.map((p) => p.token))}` : `answered all ${asked.length} AI crawlers`,
      why: 'Firewalls and CDNs can block AI crawlers before robots.txt is ever read.',
      ...(usable && turned.length ? { fix: `Asked as ${list(turned.map((p) => p.token))}, the server answered ${list([...new Set(turned.map((p) => (p.result === 'challenge' ? 'a bot check' : `HTTP ${p.status}`)))])}. Check your firewall or CDN's bot settings (on Cloudflare: Security, then Bots).` } : {}),
    });
  }
  add({
    id: 'no-js', pillar: 'geo', label: 'Readable without JavaScript', weight: 8, effort: 'dev',
    score: h.shell ? 0 : curve(h.words, [[0, 0], [20, 0.15], [60, 0.6], [120, 1]]),
    value: h.shell ? 'an empty app shell' : `${plural(h.words, 'word')} in the HTML`,
    why: 'Most AI crawlers don’t run JavaScript: what isn’t in the HTML, they never see.',
    ...(h.shell ? { fix: 'The page is empty until JavaScript runs. Render it on the server or ahead of time (SSR or static), so the text is in the HTML.' } : h.words < 120 ? { fix: `Only ${plural(h.words, 'word')} arrive in the HTML. If more appear with JavaScript, render them on the server.` } : {}),
  });
  {
    const l = facts.llms;
    const score = !l.found || l.html ? 0 : Math.max(0, (l.title ? 0.25 : 0) + (l.summary ? 0.25 : 0) + (l.links > 0 ? 0.5 : 0) - (l.bytes > 100_000 ? 0.2 : 0));
    const missing = [!l.title && 'a # title', !l.summary && 'a > summary', l.links === 0 && 'links to pages'].filter((x): x is string => Boolean(x));
    add({
      id: 'llms-txt', pillar: 'geo', label: 'llms.txt', weight: 5, effort: 'kutip',
      score,
      value: !l.found ? 'not found' : l.html ? 'a web page, not text' : `${plural(l.links, 'link')}${missing.length ? `, no ${list(missing)}` : ''}`,
      why: 'A short Markdown guide to the site, written for language models to read first.',
      ...(!l.found ? { fix: 'Add /llms.txt: a # title, a > one-line summary, then links to your pages.' } : l.html ? { fix: '/llms.txt sends back a web page. Serve a Markdown file there.' } : missing.length ? { fix: `Add ${list(missing)} to llms.txt.` } : l.bytes > 100_000 ? { fix: 'llms.txt is over 100 KB. Keep it short; the full text goes in llms-full.txt.' } : {}),
    });
  }
  add({
    id: 'llms-full', pillar: 'geo', label: 'llms-full.txt', weight: 2, effort: 'kutip',
    score: facts.llmsFull.found ? 1 : 0.5,
    value: facts.llmsFull.found ? `${round(facts.llmsFull.bytes / 1024, 1)} KB` : 'not found',
    why: 'The whole site as one Markdown file: everything an AI needs, in one read.',
    ...(facts.llmsFull.found ? {} : { fix: 'Add /llms-full.txt: every page’s text, in Markdown.' }),
  });
  if (facts.markdown) {
    const m = facts.markdown;
    add({
      id: 'markdown', pillar: 'geo', label: 'Pages in Markdown', weight: 2, effort: 'kutip',
      score: m.found ? 1 : 0.5,
      value: m.found ? `${round(m.bytes / 1024, 1)} KB for this page` : 'not found',
      why: 'An assistant that opens a page while it answers reads a Markdown copy faster and more surely than the HTML.',
      ...(m.found ? {} : { fix: 'Give each page a Markdown copy at its address with .md added (/about/ → /about/index.html.md), linked from the page with <link rel="alternate" type="text/markdown">.' }),
    });
  }
  {
    // (Content-Signal in robots.txt: what the crawlers that do get in may do with the pages)
    const said = facts.robots.parsed ? signalsFor(facts.robots.parsed) : undefined;
    const no = said ? (['ai-input', 'search', 'ai-train'] as const).filter((k) => said[k] === 'no') : [];
    const blocksAnswers = said?.['ai-input'] === 'no';
    add({
      id: 'content-signal', pillar: 'geo', label: 'Content-Signal', weight: blocksAnswers ? 5 : 0, effort: 'kutip',
      score: blocksAnswers ? 0 : 1,
      value: !said ? 'none' : no.length ? `says ${no.map((k) => `${k}=no`).join(', ')}` : 'allows search and AI use',
      why: 'A line in robots.txt (contentsignals.org) that says what the pages may be used for: search, AI answers, AI training.',
      ...(blocksAnswers ? { fix: 'robots.txt’s Content-Signal says ai-input=no, which asks AI engines not to use your pages in their answers. Set it to yes to be cited.' } : {}),
    });
  }
  add({
    id: 'depth', pillar: 'geo', label: 'Content depth', weight: 4, effort: 'content',
    score: curve(h.words, [[0, 0], [50, 0.2], [150, 0.55], [300, 0.85], [500, 1]]),
    value: `${plural(h.words, 'word')}`,
    why: 'An engine cites pages that say enough to answer with; a few lines rarely are.',
    ...(h.words < 300 ? { fix: `The main content has ${plural(h.words, 'word')}. Say more about what you do, for whom, and how: 300 words or more.` } : {}),
    metric: { value: h.words, unit: 'words', target: [300, 2500], domain: [0, 1500] },
  });
  add({
    id: 'stats', pillar: 'geo', label: 'Facts and figures', weight: 3, effort: 'content',
    score: curve(h.stats, [[0, 0.2], [1, 0.5], [3, 0.8], [6, 1]]),
    value: plural(h.stats, 'figure'),
    why: 'In the GEO study (Aggarwal et al., 2024), adding statistics was among the changes that most raised how often a page was cited.',
    ...(h.stats < 3 ? { fix: 'Back claims with specific numbers: how many, how much, how fast, since when.' } : {}),
    metric: { value: h.stats, unit: 'figures', target: [6, 50], domain: [0, 12] },
  });
  add({
    id: 'sources', pillar: 'geo', label: 'Cited sources', weight: 3, effort: 'content',
    score: Math.min(1, curve(h.sources.count, [[0, 0.2], [1, 0.6], [3, 0.9], [5, 1]]) + (h.sources.authoritative ? 0.1 : 0)),
    value: `${plural(h.sources.count, 'site')} linked${h.sources.authoritative ? `, ${h.sources.authoritative} authoritative` : ''}`,
    why: 'Pages that cite their sources are cited more: in the GEO study, citing sources raised visibility too.',
    ...(h.sources.count < 3 ? { fix: 'Link to the sources behind your claims: studies, standards, official pages.' } : {}),
  });
  add({
    id: 'quotes', pillar: 'geo', label: 'Quotations', weight: 1.5, effort: 'content',
    score: h.quotes ? 1 : 0.4,
    value: h.quotes ? plural(h.quotes, 'quotation') : 'none',
    why: 'Quotes from people with standing (customers, experts) give an answer something to attribute.',
    ...(h.quotes ? {} : { fix: 'Quote someone: a customer, an expert, a review, in a <blockquote> with their name.' }),
  });
  {
    const dates = [info.modified, info.published, facts.sitemap.homeLastmod, h.lastModified, facts.sitemap.newest].map((d) => (d ? Date.parse(d) : NaN)).filter((t) => Number.isFinite(t));
    const newest = dates.length ? Math.max(...dates) : undefined;
    const days = newest !== undefined ? Math.max(0, Math.round((facts.now - newest) / 86_400_000)) : undefined;
    add({
      id: 'freshness', pillar: 'geo', label: 'Freshness', weight: 3, effort: 'kutip',
      score: days === undefined ? 0.35 : curve(days, [[0, 1], [90, 1], [365, 0.65], [730, 0.4], [1500, 0.25]]),
      value: days === undefined ? 'no date found' : days === 0 ? 'updated today' : `updated ${days < 60 ? plural(days, 'day') : days < 730 ? plural(Math.round(days / 30.4), 'month') : plural(Math.round(days / 365), 'year')} ago`,
      why: 'Answer engines prefer recent sources, and can only tell what’s recent from a date.',
      ...(days === undefined ? { fix: 'Say when pages last changed: dateModified in JSON-LD and <lastmod> in the sitemap.' } : days > 365 ? { fix: 'Nothing has changed in over a year. Update the page, and its dateModified.' } : {}),
      ...(days !== undefined ? { metric: { value: days, unit: 'days', target: [0, 90] as [number, number], domain: [0, 730] as [number, number] } } : {}),
    });
  }
  add({
    id: 'text-ratio', pillar: 'geo', label: 'Text to code', weight: 1, effort: 'dev',
    score: curve(h.textRatio, [[0, 0.1], [1, 0.4], [5, 0.8], [10, 1]]),
    value: `${round(h.textRatio, 1)}% text`,
    why: 'The more of the HTML is text rather than code, the more an AI reads before it stops.',
    ...(h.textRatio < 5 ? { fix: `Only ${round(h.textRatio, 1)}% of the HTML is text. Move scripts, styles and inline data into files.` } : {}),
    metric: { value: round(h.textRatio, 1), unit: '%', target: [10, 100], domain: [0, 30] },
  });

  // ── AIO: does an AI know who is behind it, and trust it?
  {
    const errors = info.jsonLdErrors.length;
    const context = /schema\.org/i.test(JSON.stringify(info.jsonLd.map((n) => (n && typeof n === 'object' ? (n as Node)['@context'] : undefined))));
    add({
      id: 'json-ld', pillar: 'aio', label: 'Structured data', weight: 6, effort: 'kutip',
      score: info.jsonLd.length === 0 ? (errors ? 0.1 : 0) : errors ? 0.5 : context ? 1 : 0.7,
      value: info.jsonLd.length === 0 ? (errors ? 'JSON-LD that isn’t valid JSON' : 'no JSON-LD') : `${plural(types.size, 'type')}${errors ? `, ${plural(errors, 'broken block')}` : ''}`,
      why: 'JSON-LD states facts in a form machines don’t have to guess at: who, what, where.',
      ...(info.jsonLd.length === 0 && !errors ? { fix: 'Add JSON-LD: a WebSite, its owner (Person or Organization) and the page.' } : errors ? { fix: `${plural(errors, 'JSON-LD block isn’t', 'JSON-LD blocks aren’t')} valid JSON (${info.jsonLdErrors[0]}).` } : !context ? { fix: 'Set "@context": "https://schema.org".' } : {}),
    });
  }
  {
    const kind = owner ? typesOf(owner).find((t) => OWNER_TYPES.has(t)) ?? 'Organization' : undefined;
    const person = kind === 'Person';
    const wanted = person ? ['name', 'url', 'image', 'sameAs', 'jobTitle|description'] : ['name', 'url', 'logo|image', 'sameAs', 'description|contactPoint|email|address'];
    const has = owner ? wanted.filter((keys) => keys.split('|').some((k) => owner[k] !== undefined && owner[k] !== '')) : [];
    const lacking = wanted.filter((k) => !has.includes(k)).map((k) => k.split('|')[0] as string);
    add({
      id: 'entity', pillar: 'aio', label: 'Who is behind it', weight: 6, effort: 'kutip',
      score: owner ? 0.5 + (0.5 * has.length) / wanted.length : 0,
      value: owner ? `${kind}${str(owner.name) ? `: ${str(owner.name)}` : ''} (${has.length} of ${wanted.length} details)` : 'no Person or Organization',
      why: 'An AI vouches for a source it can identify: a named person or organization, with details that check out.',
      ...(!owner ? { fix: 'Add a Person or Organization node for who is behind the site: name, url, logo, sameAs.' } : lacking.length ? { fix: `Add ${list(lacking)} to the ${kind} node.` } : {}),
    });
    const sameAs = owner ? (Array.isArray(owner.sameAs) ? owner.sameAs : owner.sameAs ? [owner.sameAs] : []).filter((s): s is string => typeof s === 'string') : [];
    const strong = sameAs.some((s) => /wikipedia\.org|wikidata\.org/i.test(s));
    add({
      id: 'same-as', pillar: 'aio', label: 'Linked profiles', weight: 4, effort: 'kutip',
      score: Math.min(1, curve(sameAs.length, [[0, 0], [1, 0.5], [2, 0.7], [4, 1]]) + (strong ? 0.15 : 0)),
      value: sameAs.length ? `${plural(sameAs.length, 'profile')}${strong ? ', with Wikipedia or Wikidata' : ''}` : 'none',
      why: 'sameAs links tie the site to profiles AI models already know, so they can tell it’s the same entity.',
      ...(sameAs.length < 3
        ? { fix: 'List the owner’s profiles in sameAs: Wikipedia or Wikidata if there are any, LinkedIn, GitHub, Crunchbase, social accounts.' }
        : !strong
          ? { fix: 'If the owner has a Wikidata or Wikipedia page, add it to sameAs: it’s how answer engines tell a name apart from others like it.' }
          : {}),
      metric: { value: sameAs.length, unit: 'profiles', target: [4, 20], domain: [0, 8] },
    });
  }
  add({
    id: 'website', pillar: 'aio', label: 'WebSite node', weight: 2, effort: 'kutip',
    score: website ? (str(website.name) ? 1 : 0.6) : 0,
    value: website ? (str(website.name) ? `“${str(website.name)}”` : 'no name') : 'none',
    why: 'The WebSite node gives the site the name an AI should call it by.',
    ...(!website ? { fix: 'Add a WebSite node with the site’s name and address.' } : !str(website.name) ? { fix: 'Give the WebSite node a name.' } : {}),
  });
  {
    const page = [...types].find((t) => /Page$/.test(t));
    add({
      id: 'webpage', pillar: 'aio', label: 'Page node', weight: 2, effort: 'kutip',
      score: page ? 1 : 0,
      value: page ?? 'none',
      why: 'A node for the page itself (WebPage, AboutPage, ProfilePage…) says what kind of page it is.',
      ...(page ? {} : { fix: 'Add a node for the page: WebPage, or AboutPage, ProfilePage, CollectionPage….' }),
    });
  }
  {
    const loose = dangling(info.jsonLd);
    const ids = nodes.filter((n) => typeof n['@id'] === 'string').length;
    const score = nodes.length === 0 ? 0 : loose.length ? 0.5 : nodes.length === 1 ? 0.8 : ids >= 2 ? 1 : 0.6;
    add({
      id: 'graph', pillar: 'aio', label: 'Connected graph', weight: 3, effort: 'kutip',
      score,
      value: nodes.length === 0 ? 'no nodes' : loose.length ? `${plural(loose.length, 'broken reference')}` : `${plural(nodes.length, 'node')}, ${ids} with an @id`,
      why: 'Nodes joined by @id (this page, on this site, by this person) make one picture instead of loose facts.',
      ...(nodes.length === 0 ? {} : loose.length ? { fix: `${plural(loose.length, 'reference points', 'references point')} at an @id not on the page (${loose.slice(0, 2).join(', ')}).` } : ids < 2 && nodes.length > 1 ? { fix: 'Give each node an @id and join them: the page isPartOf the WebSite, the WebSite has a publisher.' } : {}),
    });
  }
  {
    const names = [str(website?.name), str(owner?.name), h.og.siteName].filter((n): n is string => Boolean(n && n.trim()));
    const title = (info.title ?? '').toLowerCase();
    const inTitle = names.some((n) => title.includes(n.toLowerCase()));
    add({
      id: 'names', pillar: 'aio', label: 'Consistent name', weight: 3, effort: 'quick',
      score: names.length === 0 ? 0.3 : inTitle ? 1 : 0.5,
      value: names.length === 0 ? 'no name declared' : inTitle ? `“${names[0]}” in the title too` : `“${names[0]}” isn’t in the title`,
      why: 'The same name in the title, og:site_name and JSON-LD lets an AI connect the brand to the page.',
      ...(names.length === 0 ? { fix: 'Declare the site’s name: og:site_name, and a name on the WebSite node.' } : !inTitle ? { fix: `Put the name (“${names[0]}”) in the title, as declared elsewhere.` } : {}),
    });
  }
  {
    const credited = h.author || nodes.some((n) => n.author !== undefined || n.publisher !== undefined || n.creator !== undefined);
    add({
      id: 'authorship', pillar: 'aio', label: 'Author or publisher', weight: 3, effort: 'kutip',
      score: credited ? 1 : owner ? 0.7 : 0,
      value: credited ? (h.author ? `by ${h.author}` : 'named in JSON-LD') : owner ? 'owner known, not credited' : 'nobody named',
      why: 'Content with a named author or publisher is easier to trust, and to credit.',
      ...(credited ? {} : { fix: 'Name who wrote or publishes the page: author or publisher in JSON-LD, linked to the owner.' }),
    });
  }
  {
    const t = h.trust;
    add({
      id: 'trust-pages', pillar: 'aio', label: 'About and contact', weight: 3, effort: 'content',
      score: (t.about ? 0.45 : 0) + (t.contact ? 0.4 : 0) + (t.privacy ? 0.15 : 0),
      value: [t.about && 'about', t.contact && 'contact', t.privacy && 'privacy'].filter(Boolean).join(', ') || 'none linked',
      why: 'An about page and a way to get in touch are the first things anyone, or any model, checks before trusting a source.',
      ...(!t.about || !t.contact ? { fix: `Link to ${list([!t.about && 'an about page', !t.contact && 'a way to contact you'].filter((x): x is string => Boolean(x)))} from the home page.` } : {}),
    });
  }
  if (sample.length) {
    const ok = sample.filter((p) => p.info.jsonLd.length > 0).length;
    add({
      id: 'site-schema', pillar: 'aio', label: 'JSON-LD across the site', weight: 3, effort: 'kutip',
      score: ok / sample.length,
      value: `${ok} of ${plural(sample.length, 'page')}`,
      why: 'Every page an engine might cite should say what it is and who is behind it, not just the home page.',
      ...(ok < sample.length ? { fix: 'Add JSON-LD to every page, not just the home page.' } : {}),
    });
  } else add({ id: 'site-schema', pillar: 'aio', label: 'JSON-LD across the site', weight: 0, effort: 'kutip', score: 1, value: 'no other pages sampled', why: 'Every page an engine might cite should say what it is and who is behind it, not just the home page.' });

  // ── the scores, and the plan
  const scored = scoreSignals(signals);
  const pillars: PillarScore[] = PILLARS.map((p) => {
    const s = scored.pillars.find((x) => x.id === p.id) as (typeof scored.pillars)[number];
    const mine = signals.filter((x) => x.pillar === p.id);
    const counts: Record<Status, number> = { pass: 0, warn: 0, fail: 0, info: 0 };
    for (const x of mine) counts[x.status]++;
    return { ...p, score: Math.round(s.score), raw: Math.round(s.raw), ...(s.cap ? { cap: s.cap } : {}), counts };
  });

  const fixed = new Map<string, number>();
  const plan: PlanStep[] = [];
  let current = scored.overall;
  const candidates = signals.filter((s) => s.weight > 0 && s.score < 0.999 && s.fix);
  for (let step = 0; step < 8; step++) {
    let best: { signal: Signal; gain: number; after: number } | undefined;
    for (const signal of candidates) {
      if (fixed.has(signal.id)) continue;
      const trial = new Map(fixed).set(signal.id, 1);
      const after = scoreSignals(signals, trial).overall;
      const gain = after - current;
      if (gain < 0.5) continue;
      const value = gain / EFFORT_COST[signal.effort];
      if (!best || value > best.gain / EFFORT_COST[best.signal.effort]) best = { signal, gain, after };
    }
    if (!best) break;
    fixed.set(best.signal.id, 1);
    current = best.after;
    plan.push({ signal: best.signal.id, pillar: best.signal.pillar, label: best.signal.label, fix: best.signal.fix as string, effort: best.signal.effort, gain: round(best.gain, 1), after: Math.round(best.after) });
  }
  const potential = Math.round(scoreSignals(signals, new Map(candidates.map((s) => [s.id, 1]))).overall);

  // ── who may come in
  const crawlers: CrawlerRow[] = ALL_CRAWLERS.map((c) => {
    const probe = facts.probes.find((p) => p.token === c.token);
    return {
      ...c,
      robots: !facts.robots.found ? 'no-file' : robotsAllows(c.token) ? 'allowed' : 'blocked',
      ...(probe ? { probe: { result: probe.result, ...(probe.status !== undefined ? { status: probe.status } : {}) } } : {}),
    };
  });

  const notes: string[] = [];
  const blocked = h.challenge || [401, 403, 429, 503].includes(h.status);
  if (blocked) notes.push(`The site turned our checker away (${h.challenge ? 'a bot check' : `HTTP ${h.status}`}), so the page scores describe that, not your real page. AI crawlers may be getting the same. To see the real page, run npx @gilbeartss/kutip check from your own computer.`);
  if (h.ms !== undefined) notes.push('Response time is one request from our checker’s server: a rough guide, not a lab measurement.');
  if (sample.length) notes.push(`Site-wide results come from ${plural(sample.length, 'other page')}, picked from across the ${facts.sitemap.found ? 'sitemap' : 'home page’s links'}.`);

  const score = Math.round(scored.overall);
  return {
    score,
    grade: gradeOf(score),
    pillars,
    signals,
    plan,
    potential: Math.max(potential, score),
    blocked,
    crawlers,
    pages: [h, ...sample].map((p) => pageRow(p, origin)),
    page: {
      url: h.url,
      ...(info.title ? { title: info.title } : {}),
      ...(info.description ? { description: info.description } : {}),
      ...(info.language ? { language: info.language } : {}),
      outline: info.headings.slice(0, 40),
      preview: preview(info.markdown, 2400),
      words: h.words,
      readingMinutes: Math.max(1, Math.round(h.words / 230)),
      ...(h.readingEase !== undefined ? { readingEase: round(h.readingEase) } : {}),
    },
    notes,
  };
}

/** The start of some Markdown, cut at a line. */
function preview(markdown: string, max: number): string {
  if (markdown.length <= max) return markdown;
  const cut = markdown.slice(0, max);
  const at = cut.lastIndexOf('\n');
  return `${cut.slice(0, at > max * 0.6 ? at : max).trimEnd()}\n…`;
}
