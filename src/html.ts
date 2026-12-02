// Reads what kutip needs from a page's HTML, without a DOM or a parser
// dependency: the title, description, canonical URL, language, robots tag,
// share image, headings, JSON-LD, pictures, and the main text as Markdown.
// Best effort: built for the HTML that site builders write, not for every
// page on the web.

/** One HTML tag's attributes (names in lower case, values decoded). */
export type Attributes = Record<string, string>;

export interface HtmlInfo {
  title?: string;
  description?: string;
  canonical?: string;
  language?: string;
  /** The robots meta tag, such as `index, follow`. */
  robots?: string;
  /** True when the robots meta tag says noindex. */
  noindex: boolean;
  /** The og:image, as written. */
  image?: string;
  /** article:modified_time or a JSON-LD dateModified, as written. */
  modified?: string;
  /** article:published_time or a JSON-LD datePublished, as written. */
  published?: string;
  /** Every h1 to h6 in the main content, in order. */
  headings: { level: number; text: string }[];
  /** Each JSON-LD block, parsed. */
  jsonLd: unknown[];
  /** JSON-LD blocks that aren't valid JSON, with the reason. */
  jsonLdErrors: string[];
  /** Pictures in the main content, as written. */
  images: { src: string; alt?: string }[];
  /** Whether the page has a <link rel="alternate"> to an llms.txt. */
  linksLlmsTxt: boolean;
  /** The page's own Markdown version, from <link rel="alternate" type="text/markdown"> (not llms.txt), as written. */
  markdownAlternate?: string;
  /** Its Atom and RSS feeds, from <link rel="alternate">, as written. */
  feeds: string[];
  /** The og:type (`website`, `article`, `profile`…). */
  ogType?: string;
  /** Questions the main content answers: a <details> whose <summary> asks, or a heading that asks, with the short answer under it. */
  questions: { question: string; answer: string }[];
  /** The main content as Markdown. */
  markdown: string;
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', deg: '°', times: '×', eacute: 'é', egrave: 'è', uuml: 'ü', ouml: 'ö', auml: 'ä',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}

// (a tag, with > allowed inside quoted attribute values)
const TAG_BODY = `(?:[^>"']|"[^"]*"|'[^']*')*`;

export function attributes(tag: string): Attributes {
  const out: Attributes = {};
  const inner = tag.replace(/^<\/?[a-z0-9-]+/i, '').replace(/\/?>$/, '');
  const re = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (const m of inner.matchAll(re)) {
    const name = (m[1] ?? '').toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

export function tags(html: string, name: string): Attributes[] {
  const re = new RegExp(`<${name}\\b${TAG_BODY}>`, 'gi');
  return [...html.matchAll(re)].map((m) => attributes(m[0]));
}

export const text = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

export function removeBlocks(html: string, names: string[]): string {
  let out = html;
  for (const name of names) out = out.replace(new RegExp(`<${name}\\b${TAG_BODY}>[\\s\\S]*?<\\/${name}\\s*>`, 'gi'), ' ');
  return out;
}

const ASKS = /[?？]\s*$/;
/** Past this many words, the text under a question is a section of an article, not an answer to quote. */
const ANSWER_WORDS = 300;

/**
 * The questions some HTML answers, in order: each <details> whose <summary>
 * is a question, with the rest of it as the answer, and each h2 to h6 that
 * is a question, with the text up to the next heading. Only short answers
 * count (300 words at most), and each question once.
 */
export function answeredQuestions(html: string): { question: string; answer: string }[] {
  const found: { at: number; question: string; answer: string }[] = [];
  const clean = removeBlocks(html.replace(/<!--[\s\S]*?-->/g, ' '), ['script', 'style', 'noscript', 'template', 'svg', 'button', 'form']);
  for (const m of clean.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/gi)) {
    const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(m[1] ?? '');
    if (summary) found.push({ at: m.index, question: text(summary[1] ?? ''), answer: text((m[1] ?? '').replace(summary[0], ' ')) });
  }
  // (with the <details> taken out, but kept the same length, so positions still line up)
  const rest = clean.replace(/<details\b[\s\S]*?<\/details>/gi, (d) => ' '.repeat(d.length));
  const headings = [...rest.matchAll(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  headings.forEach((m, i) => {
    const end = headings[i + 1]?.index ?? rest.length;
    found.push({ at: m.index, question: text(m[2] ?? ''), answer: text(rest.slice(m.index + m[0].length, end)) });
  });
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.at - b.at)
    .filter(({ question, answer }) => {
      const key = question.toLowerCase();
      if (!ASKS.test(question) || !answer || answer.split(' ').length > ANSWER_WORDS || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ question, answer }) => ({ question, answer }));
}

/** The main content: <main>, else <article>, else <body> without its header, nav, footer and asides. */
export function mainContent(html: string): string {
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  for (const name of ['main', 'article']) {
    const start = new RegExp(`<${name}\\b${TAG_BODY}>`, 'i').exec(body);
    const end = body.toLowerCase().lastIndexOf(`</${name}>`);
    if (start && end > start.index) return removeBlocks(body.slice(start.index + start[0].length, end), ['nav']);
  }
  return removeBlocks(body, ['header', 'nav', 'footer', 'aside']);
}

function dateFrom(jsonLd: unknown[], key: 'dateModified' | 'datePublished'): string | undefined {
  const stack = [...jsonLd];
  while (stack.length) {
    const node = stack.shift();
    if (Array.isArray(node)) stack.push(...node);
    else if (node && typeof node === 'object') {
      const value = (node as Record<string, unknown>)[key];
      if (typeof value === 'string') return value;
      const graph = (node as Record<string, unknown>)['@graph'];
      if (graph) stack.push(graph);
    }
  }
  return undefined;
}

/**
 * Turns a page's main content into Markdown: headings, paragraphs, lists,
 * links, inline code and code blocks. Scripts, styles, SVGs and navigation
 * are left out.
 */
export function toMarkdown(html: string, baseUrl?: string): string {
  const blocks: string[] = [];
  const keep = (s: string) => `\u0000${blocks.push(s) - 1}\u0000`;
  let s = html.replace(/<!--[\s\S]*?-->/g, ' ');
  s = removeBlocks(s, ['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'button', 'select', 'dialog', 'form']);
  // code blocks keep their line breaks
  s = s.replace(new RegExp(`<pre\\b(${TAG_BODY})>([\\s\\S]*?)<\\/pre>`, 'gi'), (_, attrs: string, inner: string) => {
    const lang = /language-([\w-]+)/.exec(attrs + inner.slice(0, 200))?.[1] ?? (/data-language="([\w-]+)"/.exec(attrs)?.[1] ?? '');
    const code = decodeEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/\n+$/, '');
    return keep(`\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`);
  });
  s = s.replace(/\s+/g, ' ');
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => {
    const code = text(inner);
    return code ? keep(`\`${code}\``) : '';
  });
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level: string, inner: string) => {
    const t = text(inner.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)] ?? ''));
    return t ? `\n\n${'#'.repeat(Number(level))} ${t}\n\n` : '';
  });
  s = s.replace(new RegExp(`<a\\b(${TAG_BODY})>([\\s\\S]*?)<\\/a>`, 'gi'), (_, attrs: string, inner: string) => {
    const label = text(inner);
    const href = attributes(`<a ${attrs}>`).href;
    if (!label) return ' ';
    if (!href || href.startsWith('#') || /^(javascript|data):/i.test(href)) return label;
    let url = href;
    try {
      if (baseUrl) url = new URL(href, baseUrl).href;
    } catch {}
    return `[${label.replace(/[[\]]/g, '')}](${url})`;
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>\s*(?:<(?:p|div|span)\b[^>]*>\s*)*/gi, '\n- ');
  s = s.replace(/<hr\b[^>]*>/gi, '\n\n---\n\n');
  s = s.replace(/<\/?(p|div|section|ul|ol|dl|dt|dd|table|thead|tbody|tr|blockquote|figure|figcaption|header|footer|article|main|aside|details|summary|address)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<\/?(td|th)\b[^>]*>/gi, ' ');
  s = s.replace(/<[^>]*>/g, '');
  s = decodeEntities(s);
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/^- *$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  // (list items that were separated by blank lines become one list)
  s = s.replace(/(^- .*)\n\n(?=- )/gm, '$1\n');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => blocks[Number(i)] ?? '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/** Reads a page's HTML. `url` is the page's address, to resolve relative links. */
export function readHtml(html: string, url?: string): HtmlInfo {
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const headEnd = clean.search(/<\/head>/i);
  const head = headEnd >= 0 ? clean.slice(0, headEnd) : clean;

  const metas = tags(head, 'meta');
  const meta = (key: string) => metas.find((m) => (m.name ?? m.property ?? '').toLowerCase() === key)?.content?.trim() || undefined;
  const links = tags(head, 'link');
  const rel = (m: Attributes) => (m.rel ?? '').toLowerCase().split(/\s+/);

  const jsonLd: unknown[] = [];
  const jsonLdErrors: string[] = [];
  for (const m of clean.matchAll(new RegExp(`<script\\b(${TAG_BODY})>([\\s\\S]*?)<\\/script>`, 'gi'))) {
    if ((attributes(`<script ${m[1] ?? ''}>`).type ?? '').trim().toLowerCase() !== 'application/ld+json') continue;
    try {
      jsonLd.push(JSON.parse(m[2] ?? ''));
    } catch (error) {
      jsonLdErrors.push(error instanceof Error ? error.message : String(error));
    }
  }

  const main = mainContent(clean);
  const headings = [...main.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => ({ level: Number(m[1]), text: text(m[2] ?? '') }))
    .filter((h) => h.text);
  const images = tags(removeBlocks(main, ['noscript']), 'img')
    .filter((a) => a.src && !a.src.startsWith('data:') && !(Number(a.width) > 0 && Number(a.width) < 48))
    .map((a) => ({ src: a.src as string, ...(a.alt ? { alt: a.alt } : {}) }));

  const alternates = links.filter((l) => rel(l).includes('alternate') && l.href);
  const isLlms = (href = '') => /llms(-full)?\.txt(\?|#|$)/.test(href);
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  const robots = meta('robots');
  return {
    title: titleMatch ? text(titleMatch[1] ?? '') || undefined : undefined,
    description: meta('description') ?? meta('og:description'),
    canonical: links.find((l) => rel(l).includes('canonical'))?.href || undefined,
    language: /<html\b[^>]*?\blang\s*=\s*["']?([\w-]+)/i.exec(clean)?.[1],
    robots,
    noindex: /\bnoindex\b|\bnone\b/i.test(robots ?? ''),
    image: meta('og:image'),
    modified: meta('article:modified_time') ?? meta('og:updated_time') ?? dateFrom(jsonLd, 'dateModified'),
    published: meta('article:published_time') ?? dateFrom(jsonLd, 'datePublished'),
    headings,
    jsonLd,
    jsonLdErrors,
    images,
    linksLlmsTxt: alternates.some((l) => isLlms(l.href)),
    markdownAlternate: alternates.find((l) => /^text\/(x-)?markdown\b/i.test(l.type ?? '') && !isLlms(l.href))?.href,
    feeds: alternates.filter((l) => /^application\/(rss|atom)\+xml\b/i.test(l.type ?? '')).map((l) => l.href as string),
    ogType: meta('og:type')?.toLowerCase(),
    questions: answeredQuestions(main),
    markdown: toMarkdown(main, url),
  };
}

/**
 * The schema.org @types in some JSON-LD: of every node, nested ones too, or
 * with `nested: false` only the top-level nodes and those in @graph.
 */
export function jsonLdTypes(jsonLd: unknown[], { nested = true }: { nested?: boolean } = {}): string[] {
  const types = new Set<string>();
  const visit = (node: unknown, top: boolean) => {
    if (Array.isArray(node)) return node.forEach((n) => visit(n, top));
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    const type = record['@type'];
    if (top || nested) for (const t of Array.isArray(type) ? type : [type]) if (typeof t === 'string') types.add(t.replace(/^(https?:\/\/)?schema\.org\//, ''));
    for (const [key, value] of Object.entries(record)) if (value && typeof value === 'object') visit(value, key === '@graph');
  };
  jsonLd.forEach((n) => visit(n, true));
  return [...types];
}
