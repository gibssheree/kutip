// schema.org JSON-LD: one graph per page, whose nodes point at each other by
// @id. Every page's graph has the same WebSite and the same owner (Person or
// Organization) under the same @ids, so search engines and answer engines
// join all the pages into one site that belongs to one person or company.
import type { Graph, Organization, Owner, Page, Person, SiteConfig, Thing } from './types.ts';
import { absolute, compact, imageOf, isoDate, pageUrl, siteRoot } from './util.ts';

/** A step in a page's breadcrumb trail. */
export interface Crumb {
  name: string;
  /** A full URL or a path on the site. */
  url: string;
}

export interface PageGraphOptions {
  /** The trail from the home page to this one. Worked out from the URL unless given; `false` leaves it out. */
  breadcrumbs?: Crumb[] | false;
  /** More nodes for the graph (a Product, an Event, an ItemList…). Point them at the others with `ids(config)`. */
  nodes?: Thing[];
}

const ARTICLE_TYPES = new Set(['Article', 'BlogPosting', 'NewsArticle', 'TechArticle', 'ScholarlyArticle', 'Report']);

function orgId(config: SiteConfig, org: Organization): string {
  if (org.id) return org.id;
  return `${org.url ? siteRoot({ url: org.url }) : siteRoot(config)}#organization`;
}

function ownerId(config: SiteConfig, owner: Owner): string {
  if (owner.type === 'Organization') return orgId(config, owner);
  return owner.id ?? `${siteRoot(config)}#person`;
}

/** The @ids kutip uses, so your own nodes can point at the site, its owner and its pages. */
export function ids(config: SiteConfig) {
  const root = siteRoot(config);
  return {
    website: `${root}#website`,
    owner: config.owner ? ownerId(config, config.owner) : undefined,
    page: (url: string) => `${absolute(config, url)}#webpage`,
    article: (url: string) => `${absolute(config, url)}#article`,
    breadcrumb: (url: string) => `${absolute(config, url)}#breadcrumb`,
  };
}

const ref = (id: string | undefined) => (id ? { '@id': id } : undefined);

function organizationNode(config: SiteConfig, org: Organization, isOwner: boolean): Thing {
  return compact({
    '@type': 'Organization',
    '@id': orgId(config, org),
    name: org.name,
    alternateName: org.alternateName,
    url: org.url ? absolute(config, org.url) : isOwner ? siteRoot(config) : undefined,
    logo: org.logo ? absolute(config, org.logo) : undefined,
    description: org.description,
    slogan: org.slogan,
    email: org.email ? `mailto:${org.email.replace(/^mailto:/, '')}` : undefined,
    sameAs: org.sameAs,
  });
}

function personNode(config: SiteConfig, person: Person): Thing {
  const address = person.address
    ? compact({ '@type': 'PostalAddress', addressLocality: person.address.locality, addressRegion: person.address.region, addressCountry: person.address.country })
    : undefined;
  return compact({
    '@type': 'Person',
    '@id': ownerId(config, person),
    name: person.name,
    alternateName: person.alternateName,
    url: person.url ? absolute(config, person.url) : siteRoot(config),
    image: person.image ? absolute(config, person.image) : undefined,
    description: person.description,
    jobTitle: person.jobTitle,
    email: person.email ? `mailto:${person.email.replace(/^mailto:/, '')}` : undefined,
    address: address && Object.keys(address).length > 1 ? address : undefined,
    worksFor: person.worksFor ? ref(orgId(config, person.worksFor)) : undefined,
    knowsAbout: person.knowsAbout,
    sameAs: person.sameAs,
  });
}

/** The nodes every page shares: the WebSite, its owner, and where the owner works. */
export function siteNodes(config: SiteConfig): Thing[] {
  const id = ids(config);
  const nodes: Thing[] = [
    compact({
      '@type': 'WebSite',
      '@id': id.website,
      url: siteRoot(config),
      name: config.name,
      description: config.description,
      inLanguage: config.language ?? 'en',
      publisher: ref(id.owner),
    }),
  ];
  const owner = config.owner;
  if (owner?.type === 'Person') {
    nodes.push(personNode(config, owner));
    if (owner.worksFor) nodes.push(organizationNode(config, owner.worksFor, false));
  } else if (owner) {
    nodes.push(organizationNode(config, owner, true));
  }
  return nodes;
}

const words = (segment: string) => {
  const text = decodeURIComponent(segment).replace(/\.html?$/, '').replace(/[-_]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The trail from the home page to this one, from its URL: Home › Blog › This post. */
export function breadcrumbsFor(config: SiteConfig, page: Pick<Page, 'url' | 'title'>): Crumb[] {
  const root = new URL(siteRoot(config));
  const url = new URL(pageUrl(config, page));
  if (url.origin !== root.origin) return [];
  const rest = url.pathname.slice(root.pathname.length).split('/').filter(Boolean);
  if (rest.length === 0) return [];
  const trailing = url.pathname.endsWith('/');
  const crumbs: Crumb[] = [{ name: config.name, url: root.href }];
  rest.forEach((segment, i) => {
    const last = i === rest.length - 1;
    const path = rest.slice(0, i + 1).join('/') + (trailing ? '/' : '');
    crumbs.push({ name: last ? page.title : words(segment), url: new URL(path, root).href });
  });
  return crumbs;
}

/**
 * One page's JSON-LD: the site, its owner and the page (and its breadcrumb
 * trail), joined by @id. Put it in the page's <head> with `jsonLd()`.
 */
export function pageGraph(config: SiteConfig, page: Page, options: PageGraphOptions = {}): Graph {
  const id = ids(config);
  const url = pageUrl(config, page);
  const isHome = url === siteRoot(config);
  const type = page.type ?? 'WebPage';
  const isArticle = ARTICLE_TYPES.has(type);
  const pageType = isArticle ? 'WebPage' : type;
  const images = (page.images ?? []).map((image) => imageOf(config, image).url);
  const crumbs = options.breadcrumbs === false ? [] : (options.breadcrumbs ?? breadcrumbsFor(config, page));
  const aboutOwner = isHome || pageType === 'ProfilePage' || pageType === 'AboutPage';
  const language = page.language ?? config.language ?? 'en';

  const nodes: Thing[] = [...siteNodes(config)];
  nodes.push(
    compact({
      '@type': pageType,
      '@id': id.page(url),
      url,
      name: page.title,
      description: page.description,
      isPartOf: ref(id.website),
      about: aboutOwner ? ref(id.owner) : undefined,
      mainEntity: pageType === 'ProfilePage' ? ref(id.owner) : undefined,
      primaryImageOfPage: images[0],
      datePublished: isoDate(page.published, true),
      dateModified: isoDate(page.modified, true),
      breadcrumb: crumbs.length ? ref(id.breadcrumb(url)) : undefined,
      inLanguage: language,
    }),
  );
  if (isArticle) {
    nodes.push(
      compact({
        '@type': type,
        '@id': id.article(url),
        headline: page.title,
        description: page.description,
        image: images.length ? images : undefined,
        datePublished: isoDate(page.published, true),
        dateModified: isoDate(page.modified ?? page.published, true),
        author: ref(id.owner),
        publisher: ref(id.owner),
        mainEntityOfPage: ref(id.page(url)),
        isPartOf: ref(id.website),
        inLanguage: language,
      }),
    );
  }
  if (crumbs.length) {
    nodes.push({
      '@type': 'BreadcrumbList',
      '@id': id.breadcrumb(url),
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: absolute(config, c.url) })),
    });
  }
  nodes.push(...(options.nodes ?? []));
  return { '@context': 'https://schema.org', '@graph': nodes };
}

/** JSON for a <script type="application/ld+json"> tag: it can never close its own tag. */
export const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');
