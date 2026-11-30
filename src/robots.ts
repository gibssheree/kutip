// robots.txt: who may crawl what. kutip can write a simple one, and read
// any one to tell whether a crawler may fetch a page (the rules in RFC 9309:
// the most specific group for the crawler, else *, then the longest
// matching rule, Allow winning a tie).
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

/** The crawlers that read pages for AI answers and search, by the names they use in robots.txt. */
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
  { token: 'Applebot-Extended', owner: 'Apple', use: 'training' },
];

export interface RobotsOptions {
  /** Paths to keep crawlers out of (`/api/`, `/admin/`). */
  disallow?: string[];
  /** Add a Sitemap line. Defaults to true. */
  sitemap?: boolean;
}

/** A robots.txt that lets every crawler in (naming the AI ones), points at the sitemap and mentions llms.txt. */
export function robotsTxt(config: Pick<SiteConfig, 'url'>, options: RobotsOptions = {}): string {
  const lines = [
    `# For AI assistants, a short version of this site: ${absolute(config, 'llms.txt')}`,
    '',
    'User-agent: *',
    ...CRAWLERS.map((c) => `User-agent: ${c.token}`),
    'Allow: /',
    ...(options.disallow ?? []).map((path) => `Disallow: ${path}`),
  ];
  if (options.sitemap !== false) lines.push('', `Sitemap: ${new URL('sitemap.xml', siteRoot(config)).href}`);
  return `${lines.join('\n')}\n`;
}

interface Group {
  agents: string[];
  rules: { allow: boolean; path: string }[];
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

/** Whether robots.txt lets this crawler fetch this path. A crawler with no group of its own follows `*`. */
export function isAllowed(robots: Robots, crawler: string, path = '/'): boolean {
  const name = crawler.toLowerCase();
  let groups = robots.groups.filter((g) => g.agents.includes(name));
  if (groups.length === 0) groups = robots.groups.filter((g) => g.agents.includes('*'));
  let best: { allow: boolean; length: number } | undefined;
  for (const rule of groups.flatMap((g) => g.rules)) {
    if (!ruleMatches(rule.path, path)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow)) best = { allow: rule.allow, length };
  }
  return best?.allow ?? true;
}
