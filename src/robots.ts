// robots.txt: who may crawl what. kutip can write a simple one, and read
// any one to tell whether a crawler may fetch a page (the rules in RFC 9309:
// the most specific group for the crawler, else *, then the longest
// matching rule, Allow winning a tie). It also reads and writes the
// Content-Signal line (contentsignals.org): what the pages may be used for.
import type { SiteConfig } from './types.ts';
import { absolute, siteRoot } from './util.ts';

export interface Crawler {
  /** The name it goes by in robots.txt. */
  token: string;
  /** Whose it is. */
  owner: string;
  /** What letting it in does. */
  use: 'answers' | 'training' | 'search';
}

/**
 * The crawlers that read pages for AI answers, search and training, by the
 * names they use in robots.txt. A training crawler is how a model comes to
 * know a site without looking it up: CCBot (Common Crawl) gathers much of
 * what language models learn from.
 */
export const CRAWLERS: readonly Crawler[] = [
  { token: 'OAI-SearchBot', owner: 'OpenAI', use: 'answers' },
  { token: 'ChatGPT-User', owner: 'OpenAI', use: 'answers' },
  { token: 'GPTBot', owner: 'OpenAI', use: 'training' },
  { token: 'Claude-SearchBot', owner: 'Anthropic', use: 'answers' },
  { token: 'Claude-User', owner: 'Anthropic', use: 'answers' },
  { token: 'ClaudeBot', owner: 'Anthropic', use: 'training' },
  { token: 'PerplexityBot', owner: 'Perplexity', use: 'answers' },
  { token: 'Perplexity-User', owner: 'Perplexity', use: 'answers' },
  { token: 'Google-Extended', owner: 'Google (Gemini)', use: 'training' },
  { token: 'Googlebot', owner: 'Google', use: 'search' },
  { token: 'Bingbot', owner: 'Microsoft (Bing, Copilot)', use: 'search' },
  { token: 'Applebot', owner: 'Apple (Siri, Spotlight)', use: 'search' },
  { token: 'Applebot-Extended', owner: 'Apple', use: 'training' },
  { token: 'DuckAssistBot', owner: 'DuckDuckGo', use: 'answers' },
  { token: 'MistralAI-User', owner: 'Mistral (Le Chat)', use: 'answers' },
  { token: 'Meta-ExternalFetcher', owner: 'Meta', use: 'answers' },
  { token: 'Meta-ExternalAgent', owner: 'Meta', use: 'training' },
  { token: 'Amazonbot', owner: 'Amazon', use: 'training' },
  { token: 'CCBot', owner: 'Common Crawl', use: 'training' },
];

/** What the pages may be used for, as a Content-Signal line. Each is yes unless set to false. */
export interface ContentSignals {
  /** Search results: links and short snippets. */
  search?: boolean;
  /** AI answers that read the page as they answer (retrieval, grounding). */
  aiInput?: boolean;
  /** Training or fine-tuning AI models. */
  aiTrain?: boolean;
}

export interface RobotsOptions {
  /** Paths to keep crawlers out of (`/api/`, `/admin/`). */
  disallow?: string[];
  /** Add a Sitemap line. Defaults to true. */
  sitemap?: boolean;
  /** More Sitemap lines, such as a feed (search engines read Atom and RSS feeds as sitemaps). */
  sitemaps?: string[];
  /** The Content-Signal line: what the pages may be used for. Everything is allowed unless you say otherwise; `false` leaves the line out. */
  signals?: ContentSignals | false;
}

const yesNo = (value: boolean | undefined) => (value === false ? 'no' : 'yes');

/** `search=yes, ai-input=yes, ai-train=no` */
export function contentSignal(signals: ContentSignals = {}): string {
  return `search=${yesNo(signals.search)}, ai-input=${yesNo(signals.aiInput)}, ai-train=${yesNo(signals.aiTrain)}`;
}

/**
 * A robots.txt that lets every crawler in (naming the AI ones), says what
 * the pages may be used for, points at the sitemap and mentions llms.txt.
 */
export function robotsTxt(config: Pick<SiteConfig, 'url'>, options: RobotsOptions = {}): string {
  const lines = [`# For AI assistants, a short version of this site: ${absolute(config, 'llms.txt')}`];
  if (options.signals !== false) lines.push('# Content-Signal says what these pages may be used for: search, AI answers (ai-input) and AI training (ai-train). See contentsignals.org');
  lines.push('', 'User-agent: *', ...CRAWLERS.map((c) => `User-agent: ${c.token}`));
  if (options.signals !== false) lines.push(`Content-Signal: ${contentSignal(options.signals)}`);
  lines.push('Allow: /', ...(options.disallow ?? []).map((path) => `Disallow: ${path}`));
  const sitemaps = [...(options.sitemap !== false ? [new URL('sitemap.xml', siteRoot(config)).href] : []), ...(options.sitemaps ?? []).map((s) => absolute(config, s))];
  if (sitemaps.length) lines.push('', ...sitemaps.map((s) => `Sitemap: ${s}`));
  return `${lines.join('\n')}\n`;
}

interface Group {
  agents: string[];
  rules: { allow: boolean; path: string }[];
  /** The group's Content-Signal, as written: `{ search: 'yes', 'ai-train': 'no' }`. */
  signals?: Record<string, string>;
}

export interface Robots {
  groups: Group[];
  sitemaps: string[];
}

/** Reads a robots.txt into its groups of rules and its Sitemap lines. */
export function parseRobots(text: string): Robots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | undefined;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const field = (match[1] ?? '').toLowerCase();
    const value = (match[2] ?? '').trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (field === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }
    lastWasAgent = false;
    if (field === 'content-signal' && current) {
      for (const pair of value.split(',')) {
        const [name, setting] = pair.split('=').map((p) => p.trim().toLowerCase());
        if (name && setting) current.signals = { ...current.signals, [name]: setting };
      }
      continue;
    }
    if ((field === 'allow' || field === 'disallow') && current) {
      // (an empty Disallow allows everything: it's no rule at all)
      if (value || field === 'allow') current.rules.push({ allow: field === 'allow', path: value });
    }
  }
  return { groups, sitemaps };
}

function ruleMatches(pattern: string, path: string): boolean {
  if (pattern === '') return false;
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${regex}${anchored ? '$' : ''}`).test(path);
}

/** The groups a crawler follows: its own, else `*`. */
function groupsFor(robots: Robots, crawler: string): Group[] {
  const name = crawler.toLowerCase();
  const own = robots.groups.filter((g) => g.agents.includes(name));
  return own.length ? own : robots.groups.filter((g) => g.agents.includes('*'));
}

/** The Content-Signal a crawler is given (its own group's, else `*`'s), or undefined when there's none. */
export function signalsFor(robots: Robots, crawler = '*'): Record<string, string> | undefined {
  const found = groupsFor(robots, crawler).filter((g) => g.signals);
  return found.length ? Object.assign({}, ...found.map((g) => g.signals)) : undefined;
}

/** Whether robots.txt lets this crawler fetch this path. A crawler with no group of its own follows `*`. */
export function isAllowed(robots: Robots, crawler: string, path = '/'): boolean {
  const groups = groupsFor(robots, crawler);
  let best: { allow: boolean; length: number } | undefined;
  for (const rule of groups.flatMap((g) => g.rules)) {
    if (!ruleMatches(rule.path, path)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow)) best = { allow: rule.allow, length };
  }
  return best?.allow ?? true;
}
