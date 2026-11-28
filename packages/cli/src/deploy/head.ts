/**
 * The part of the page's `<head>` that comes from the settings: its title and description, what a
 * link to the site shows when it is pasted somewhere, and whether search engines may list it.
 * The web app is built without knowing any of this; the block between the two marks in its
 * index.html is rewritten from config/site.jsonc after a build and again before every deploy.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Config } from '@jam/core';

const START = '<!-- site-head:start -->';
const END = '<!-- site-head:end -->';
/** The picture a pasted link shows: packages/web/public/share.png, 1200 by 630. */
const SHARE_IMAGE = 'share.png';

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The tags for a site, one per line. */
export const siteHeadTags = (site: Config['site']['site']): string[] => {
  const title = escapeHtml(site.title);
  const description = escapeHtml(site.description.trim());
  // The address with one slash at its end: what the links and the picture hang from.
  const base = site.baseUrl ? `${site.baseUrl.replace(/\/+$/, '')}/` : undefined;
  return [
    // Off unless asked for: a personal map is not something to find by searching.
    ...(site.indexing ? [] : ['<meta name="robots" content="noindex" />']),
    ...(description ? [`<meta name="description" content="${description}" />`] : []),
    ...(base ? [`<link rel="canonical" href="${escapeHtml(base)}" />`] : []),
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${title}" />`,
    `<meta property="og:title" content="${title}" />`,
    ...(description ? [`<meta property="og:description" content="${description}" />`] : []),
    ...(base
      ? [
          `<meta property="og:url" content="${escapeHtml(base)}" />`,
          `<meta property="og:image" content="${escapeHtml(base)}${SHARE_IMAGE}" />`,
          '<meta property="og:image:width" content="1200" />',
          '<meta property="og:image:height" content="630" />',
          '<meta name="twitter:card" content="summary_large_image" />',
        ]
      : ['<meta name="twitter:card" content="summary" />']),
  ];
};

/**
 * An index.html with its title and the marked block set from the settings. Undefined when the
 * page has no marks: one built by an older version of the web app, which is left as it is.
 */
export const withSiteHead = (html: string, site: Config['site']['site']): string | undefined => {
  const from = html.indexOf(START);
  const to = html.indexOf(END);
  if (from < 0 || to < from) return undefined;
  const indent = /[ \t]*$/.exec(html.slice(0, from))?.[0] ?? '';
  const block = [START, ...siteHeadTags(site), END].join(`\n${indent}`);
  return `${html.slice(0, from)}${block}${html.slice(to + END.length)}`.replace(
    /<title>[^<]*<\/title>/,
    `<title>${escapeHtml(site.title)}</title>`,
  );
};

/**
 * Sets the head of `dir`/index.html from the settings. Returns whether the file is now right:
 * false when there is no page there yet, or it has no marks.
 */
export const applySiteHead = (dir: string, site: Config['site']['site']): boolean => {
  const file = join(dir, 'index.html');
  if (!existsSync(file)) return false;
  const html = readFileSync(file, 'utf8');
  const next = withSiteHead(html, site);
  if (next === undefined) return false;
  if (next !== html) writeFileSync(file, next);
  return true;
};
