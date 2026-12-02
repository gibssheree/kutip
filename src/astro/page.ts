// What <Kutip /> works out for a page: its full URL (by the same rules as
// the files kutip writes, so the @ids match) and its JSON-LD graph.
import { pageGraph, type Crumb } from '../schema.ts';
import type { Graph, Image, Page, PageType, Question, Thing } from '../types.ts';
import { absolute } from '../util.ts';
import type { ComponentConfig } from './index.ts';

export interface KutipProps {
  /** The page's title, without the site name. Defaults to the site's name. */
  title?: string;
  /** Defaults to the site's description. */
  description?: string;
  /** schema.org type, such as ProfilePage, AboutPage, BlogPosting. Defaults to WebPage. */
  type?: PageType;
  /** The page's full URL. Worked out from the address unless given. */
  url?: string;
  /** The page's main picture (or pictures), as full URLs or paths. */
  image?: string | Image | (string | Image)[];
  /** When it was first published. For articles. */
  published?: string | Date;
  /** When it last changed. */
  modified?: string | Date;
  /** The trail from the home page. Worked out from the URL unless given; `false` leaves it out. */
  breadcrumbs?: Crumb[] | false;
  /** More schema.org nodes for this page (a Product, an Event…). */
  nodes?: Thing[];
  /** Questions the page answers where people can see them: a FAQPage in its JSON-LD. */
  questions?: Question[];
  /** The pages this one lists (a blog's posts): an ItemList in its JSON-LD. */
  items?: { url: string; title: string }[];
  /** Adds <link rel="alternate"> to llms.txt. Defaults to true. */
  llmsLink?: boolean;
}

/** The path relative to the site, by the site's trailing-slash rules: /docs/about → about/ (base /docs/, directory format). */
export function relativePath(config: Pick<ComponentConfig, 'base' | 'trailingSlash' | 'format'>, pathname: string): string {
  const base = config.base.endsWith('/') ? config.base : `${config.base}/`;
  let path = pathname.startsWith(base) ? pathname.slice(base.length) : pathname === base.slice(0, -1) ? '' : pathname.replace(/^\//, '');
  path = path.replace(/(^|\/)index(\.html)?$/, '$1').replace(/\.html$/, '');
  if (path === '') return '';
  const slash = config.trailingSlash === 'always' || (config.trailingSlash === 'ignore' && config.format === 'directory');
  const none = config.trailingSlash === 'never' || (config.trailingSlash === 'ignore' && config.format === 'file');
  if (slash && !path.endsWith('/')) return `${path}/`;
  if (none) return path.replace(/\/$/, '');
  return path;
}

const key = (url: string) => url.replace(/\/+$/, '');

/** The page's full URL and its JSON-LD. */
export function kutipPage(config: ComponentConfig, pathname: string, props: KutipProps = {}): { url: string; graph: Graph } {
  const site = { ...config.site, pages: [] };
  const url = props.url ? absolute(site, props.url) : absolute(site, relativePath(config, pathname) || './');
  const fromConfig = config.pages.find((p) => key(absolute(site, p.url)) === key(url));
  const images = props.image === undefined ? undefined : Array.isArray(props.image) ? props.image : [props.image];
  const page: Page = {
    ...fromConfig,
    url,
    title: props.title ?? fromConfig?.title ?? config.site.name,
  };
  const description = props.description ?? fromConfig?.description ?? config.site.description;
  if (description) page.description = description;
  if (props.type) page.type = props.type;
  if (images) page.images = images;
  else if (!page.images && config.site.image) page.images = [config.site.image];
  if (props.published) page.published = props.published;
  if (props.modified) page.modified = props.modified;
  if (props.questions) page.questions = props.questions;
  if (props.items) page.items = props.items;
  return { url, graph: pageGraph(site, page, { breadcrumbs: props.breadcrumbs, nodes: props.nodes }) };
}
