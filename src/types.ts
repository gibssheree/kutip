/** A person: the site's owner on a personal site or portfolio. */
export interface Person {
  type: 'Person';
  name: string;
  /** Their home page. Defaults to the site's URL. */
  url?: string;
  /** A photo, as a full URL or a path on the site. */
  image?: string;
  description?: string;
  jobTitle?: string;
  email?: string;
  /** Other names they go by. */
  alternateName?: string[];
  /** Their profiles elsewhere (GitHub, LinkedIn, X…): this is how answer engines know they're the same person. A Wikidata or Wikipedia page, if there is one, tells them apart from others of the same name. */
  sameAs?: string[];
  /** Topics and skills, as plain words. */
  knowsAbout?: string[];
  /** Where they work. */
  worksFor?: Organization;
  /** A city or region, and a country. */
  address?: Address;
  /** A fixed @id, if you already use one elsewhere. Defaults to `<site>#person`. */
  id?: string;
}

/** Where someone or something is: as much of it as you want known. */
export interface Address {
  street?: string;
  locality?: string;
  region?: string;
  postalCode?: string;
  /** A country name or its two-letter code. */
  country?: string;
}

/** A company, project or group: the site's owner on a business or product site. */
export interface Organization {
  type: 'Organization';
  name: string;
  /** Its home page. Defaults to the site's URL when it owns the site. */
  url?: string;
  /** A logo, as a full URL or a path on the site. */
  logo?: string;
  description?: string;
  email?: string;
  slogan?: string;
  alternateName?: string[];
  /** Its profiles elsewhere (GitHub, LinkedIn, X, Crunchbase…). A Wikidata or Wikipedia page, if there is one, lets answer engines tell it apart from others of the same name. */
  sameAs?: string[];
  /** A more exact schema.org type: LocalBusiness, Restaurant, Store, ProfessionalService, Corporation, NGO, EducationalOrganization… Defaults to Organization. */
  kind?: string;
  /** Its registered name, if it differs from `name`. */
  legalName?: string;
  /** When it was founded (an ISO date, or a year). */
  foundingDate?: string;
  /** Who founded it, by name. The site's owner, by the same name, is linked by @id. */
  founder?: string | string[];
  /** Where it is. */
  address?: Address;
  /** Where it works or sells: cities, regions or countries. */
  areaServed?: string | string[];
  telephone?: string;
  /** What it does or knows, as plain words. */
  knowsAbout?: string[];
  /** A fixed @id, if you already use one elsewhere. Defaults to `<its url>#organization`. */
  id?: string;
}

export type Owner = Person | Organization;

/** A picture on a page, for the sitemap and the page's JSON-LD. */
export interface Image {
  /** A full URL or a path on the site. */
  url: string;
  /** What it shows. */
  alt?: string;
}

/** The schema.org type of a page. Any other schema.org type also works. */
export type PageType =
  | 'WebPage'
  | 'AboutPage'
  | 'ContactPage'
  | 'ProfilePage'
  | 'CollectionPage'
  | 'FAQPage'
  | 'ItemPage'
  | 'SearchResultsPage'
  | 'Article'
  | 'BlogPosting'
  | 'NewsArticle'
  | 'TechArticle'
  | (string & {});

/** One page of the site. */
export interface Page {
  /** A full URL or a path on the site (`/about`). */
  url: string;
  title: string;
  /** A sentence or two: what the page is for. */
  description?: string;
  /** The heading this page is listed under in llms.txt ("Docs", "Blog"…). Defaults to "Pages". */
  section?: string;
  /** Leave it out of the short llms.txt, under "Optional" (still in llms-full.txt). */
  optional?: boolean;
  /** schema.org type. Defaults to WebPage (ProfilePage or AboutPage are good for a personal home page). */
  type?: PageType;
  /** The page's main headings, in order. */
  headings?: string[];
  /** The page's text, as Markdown, for llms-full.txt. */
  content?: string;
  images?: (string | Image)[];
  /** When the page last changed (an ISO date or a Date). */
  modified?: string | Date;
  /** When it was first published (an ISO date or a Date). For articles. */
  published?: string | Date;
  /** The page's language, if it differs from the site's (`en`, `id`…). */
  language?: string;
  /** Kept out of llms.txt and the sitemap. */
  noindex?: boolean;
  /** Questions the page answers in its own text. Its JSON-LD marks them up as a FAQPage (not on an article). */
  questions?: Question[];
  /** The pages this one lists, such as a blog's posts: an ItemList in its JSON-LD. */
  items?: { url: string; title: string }[];
}

/** A link in llms.txt: `[title](url): description`. */
export interface Link {
  title: string;
  url: string;
  description?: string;
}

/** A hand-written part of llms.txt. */
export interface Section {
  title: string;
  /** A paragraph under the heading. */
  text?: string;
  links?: Link[];
}

/** A question people ask about the site or its owner, answered in a sentence or two. */
export interface Question {
  question: string;
  answer: string;
}

/** Everything kutip needs to know about a site. */
export interface SiteConfig {
  /** The site's name: the person, product or company. */
  name: string;
  /** The site's address, such as `https://example.com`. */
  url: string;
  /** One or two sentences: who or what this is. It opens llms.txt. */
  description?: string;
  /** A longer paragraph or two, in Markdown, after the description. */
  about?: string;
  /** Short facts, one per line ("Based in: Bali, Indonesia"). */
  facts?: string[];
  /** The site's language. Defaults to `en`. */
  language?: string;
  /** Who the site belongs to. */
  owner?: Owner;
  /** The site's share image or logo, as a full URL or a path. */
  image?: string;
  pages?: Page[];
  /** Hand-written parts of llms.txt, before the pages (projects, products, links elsewhere). */
  sections?: Section[];
  /** Questions people ask, answered. They end llms.txt. */
  questions?: Question[];
}

/** A schema.org node, as JSON-LD. */
export type Thing = { '@type': string | string[]; '@id'?: string; [key: string]: unknown };

/** A JSON-LD document: one graph of nodes that point at each other by @id. */
export interface Graph {
  '@context': 'https://schema.org';
  '@graph': Thing[];
}
