import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { applySiteHead, siteHeadTags, withSiteHead } from '../src/deploy/head.ts';
import { headersFile } from '../src/deploy/headers.ts';

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>Japan Activity Map</title>
    <!-- site-head:start -->
    <meta name="robots" content="noindex" />
    <!-- site-head:end -->
  </head>
  <body><div id="root"></div></body>
</html>
`;
const site = (over: Record<string, unknown> = {}) => ({
  title: 'My map',
  description: '',
  indexing: false,
  ...over,
});

test('with indexing off the page says noindex, and a link preview still has a title', () => {
  const tags = siteHeadTags(site()).join('\n');
  assert.match(tags, /<meta name="robots" content="noindex" \/>/);
  assert.match(tags, /<meta property="og:title" content="My map" \/>/);
  // No address yet: nothing that needs one, and the small card.
  assert.doesNotMatch(tags, /canonical|og:url|og:image/);
  assert.match(tags, /twitter:card" content="summary"/);
});

test('with an address the preview has its picture and the page its canonical link', () => {
  const tags = siteHeadTags(
    site({
      baseUrl: 'https://map.example.com/japan',
      description: 'Peaks & trails',
      indexing: true,
    }),
  ).join('\n');
  assert.doesNotMatch(tags, /noindex/);
  assert.match(tags, /<link rel="canonical" href="https:\/\/map.example.com\/japan\/" \/>/);
  assert.match(tags, /og:image" content="https:\/\/map.example.com\/japan\/share.png"/);
  assert.match(tags, /name="description" content="Peaks &amp; trails"/);
  assert.match(tags, /summary_large_image/);
});

test('the marked block and the title are replaced, and a title cannot break the page', () => {
  const html = withSiteHead(PAGE, site({ title: 'A "map" <of> mine' })) ?? '';
  assert.match(html, /<title>A &quot;map&quot; &lt;of&gt; mine<\/title>/);
  assert.match(html, /og:title" content="A &quot;map&quot; &lt;of&gt; mine"/);
  assert.equal(html.match(/site-head:start/g)?.length, 1);
  // Applying it again changes nothing, and the rest of the page is as it was.
  assert.equal(withSiteHead(html, site({ title: 'A "map" <of> mine' })), html);
  assert.match(html, /<body><div id="root"><\/div><\/body>/);
  assert.equal(withSiteHead('<html><head><title>x</title></head></html>', site()), undefined);
});

test('a page on disk is rewritten in place; no page, or one without marks, is left alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jam-head-'));
  assert.equal(applySiteHead(dir, site()), false);
  writeFileSync(join(dir, 'index.html'), PAGE);
  assert.equal(applySiteHead(dir, site({ indexing: true })), true);
  assert.doesNotMatch(readFileSync(join(dir, 'index.html'), 'utf8'), /noindex/);
  writeFileSync(join(dir, 'index.html'), '<html></html>');
  assert.equal(applySiteHead(dir, site()), false);
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), '<html></html>');
});

test('the host says noindex too when indexing is off', () => {
  assert.match(headersFile([], undefined, 'netlify', false), /^  X-Robots-Tag: noindex$/m);
  assert.doesNotMatch(headersFile([], undefined, 'netlify', true), /noindex/);
});
