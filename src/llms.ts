// llms.txt: the site in plain Markdown, for AI assistants and answer engines
// that would rather read a page than run it (the convention at llmstxt.org).
// A title, a one-line summary, a few facts, then lists of links by section.
// llms-full.txt is the same with every page's text in it, for a tool that
// wants the whole site in one read.
import type { Link, Owner, Page, Question, Section, SiteConfig } from './types.ts';
import { oneLine, pageUrl, visiblePages, withoutTitle } from './util.ts';

const link = (l: Link) => `- [${oneLine(l.title).replace(/[[\]]/g, '')}](${l.url})${l.description ? `: ${oneLine(l.description)}` : ''}`;

/** The short facts under the summary: the config's own, or a few from its owner. */
function facts(config: SiteConfig): string[] {
  if (config.facts) return config.facts;
  const owner = config.owner;
  if (!owner) return [];
  return ownerFacts(owner);
}

function ownerFacts(owner: Owner): string[] {
  const out: string[] = [];
  if (owner.type === 'Person') {
    out.push(`Name: ${owner.name}${owner.alternateName?.length ? ` (also ${owner.alternateName.join(', ')})` : ''}`);
    if (owner.jobTitle) out.push(`Role: ${owner.jobTitle}`);
    if (owner.worksFor) out.push(`Works at: ${owner.worksFor.url ? `[${owner.worksFor.name}](${owner.worksFor.url})` : owner.worksFor.name}`);
    const place = [owner.address?.locality, owner.address?.region, owner.address?.country].filter(Boolean).join(', ');
    if (place) out.push(`Based in: ${place}`);
    if (owner.knowsAbout?.length) out.push(`Knows about: ${owner.knowsAbout.join(', ')}`);
  } else {
    out.push(`Organization: ${owner.name}${owner.alternateName?.length ? ` (also ${owner.alternateName.join(', ')})` : ''}`);
    if (owner.legalName && owner.legalName !== owner.name) out.push(`Legal name: ${owner.legalName}`);
    if (owner.slogan) out.push(`Slogan: ${owner.slogan}`);
    if (owner.foundingDate) out.push(`Founded: ${owner.foundingDate}`);
    if (owner.founder) out.push(`Founded by: ${[owner.founder].flat().join(', ')}`);
    const place = [owner.address?.locality, owner.address?.region, owner.address?.country].filter(Boolean).join(', ');
    if (place) out.push(`Based in: ${place}`);
    if (owner.areaServed) out.push(`Serves: ${[owner.areaServed].flat().join(', ')}`);
    if (owner.knowsAbout?.length) out.push(`Works on: ${owner.knowsAbout.join(', ')}`);
    if (owner.telephone) out.push(`Phone: ${owner.telephone}`);
  }
  if (owner.email) out.push(`Email: ${owner.email}`);
  if (owner.sameAs?.length) out.push(`Elsewhere: ${owner.sameAs.join(', ')}`);
  return out;
}

/** The pages, grouped by their section, in the order the sections first appear. Optional pages come last, on their own. */
function pageSections(config: SiteConfig): { sections: Section[]; optional: Link[] } {
  const groups = new Map<string, Link[]>();
  const optional: Link[] = [];
  for (const page of visiblePages(config)) {
    const l: Link = { title: page.title, url: pageUrl(config, page), description: page.description };
    if (page.optional) {
      optional.push(l);
      continue;
    }
    const name = page.section ?? 'Pages';
    groups.set(name, [...(groups.get(name) ?? []), l]);
  }
  return { sections: [...groups].map(([title, links]) => ({ title, links })), optional };
}

/** Hand-written sections and page sections of the same name become one. */
function mergeSections(written: Section[], fromPages: Section[]): Section[] {
  const out = written.map((s) => ({ ...s, links: [...(s.links ?? [])] }));
  for (const section of fromPages) {
    const same = out.find((s) => s.title.toLowerCase() === section.title.toLowerCase());
    if (same) same.links.push(...(section.links ?? []));
    else out.push({ ...section, links: [...(section.links ?? [])] });
  }
  return out;
}

function header(config: SiteConfig): string {
  const parts = [`# ${oneLine(config.name)}`];
  if (config.description) parts.push(`> ${oneLine(config.description)}`);
  if (config.about) parts.push(config.about.trim());
  const list = facts(config);
  if (list.length) parts.push(list.map((f) => `- ${oneLine(f)}`).join('\n'));
  return parts.join('\n\n');
}

function sectionText(section: Section): string {
  const parts = [`## ${oneLine(section.title)}`];
  if (section.text) parts.push(section.text.trim());
  if (section.links?.length) parts.push(section.links.map(link).join('\n'));
  return parts.join('\n\n');
}

function questionsText(questions: Question[] | undefined): string | undefined {
  if (!questions?.length) return undefined;
  return ['## Questions people ask', ...questions.map((q) => `### ${oneLine(q.question)}\n\n${q.answer.trim()}`)].join('\n\n');
}

/**
 * The site's llms.txt: its name, what it is, a few facts, and a list of
 * links by section, with each page's description. Pages marked `optional`
 * go under "## Optional", which a tool short on room may skip.
 */
export function llmsTxt(config: SiteConfig): string {
  const { sections, optional } = pageSections(config);
  const parts = [header(config), ...mergeSections(config.sections ?? [], sections).map(sectionText)];
  const questions = questionsText(config.questions);
  if (questions) parts.push(questions);
  if (optional.length) parts.push(sectionText({ title: 'Optional', links: optional }));
  return `${parts.join('\n\n')}\n`;
}

/** Moves a page's headings down two levels (# → ###), so they sit under the page's own ## heading. */
function demote(markdown: string, title: string): string {
  // (a page usually starts with its own title as a heading: it's already the ## above)
  let fence = false;
  return withoutTitle(markdown, title)
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return line;
      return line.replace(/^(#{1,6})(\s)/, (_, hashes: string, space: string) => `${'#'.repeat(Math.min(6, hashes.length + 2))}${space}`);
    })
    .join('\n')
    .trim();
}

function pageText(config: SiteConfig, page: Page): string {
  const parts = [`## ${oneLine(page.title)}`, `URL: ${pageUrl(config, page)}`];
  // (the description, unless the text already says it)
  if (page.description && !oneLine(page.content ?? '').includes(oneLine(page.description))) parts.push(oneLine(page.description));
  if (page.content?.trim()) parts.push(demote(page.content, page.title));
  else if (page.headings?.length) parts.push(page.headings.map((h) => `- ${oneLine(h)}`).join('\n'));
  return parts.join('\n\n');
}

/**
 * The site's llms-full.txt: the same opening as llms.txt, then every page
 * in full (its URL, description and text), so one read covers the site.
 */
export function llmsFullTxt(config: SiteConfig): string {
  const pages = visiblePages(config);
  const parts = [header(config), ...(config.sections ?? []).map(sectionText), ...pages.map((p) => pageText(config, p))];
  const questions = questionsText(config.questions);
  if (questions) parts.push(questions);
  return `${parts.join('\n\n')}\n`;
}
