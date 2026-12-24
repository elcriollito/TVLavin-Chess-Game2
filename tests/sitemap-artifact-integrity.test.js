import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { updateBlogSitemap, validateSitemap } from '../scripts/sitemap-integrity.mjs';

const shell = `<?xml version="1.0"?><urlset><url><loc>https://www.caissa-chess.org/tools/polyglot-reader</loc></url>
  <!-- BLOG_ARTICLES_START -->
  <url><loc>https://www.caissa-chess.org/blog/removed-draft</loc></url>
  <!-- BLOG_ARTICLES_END -->
</urlset>`;
const articles = [
  { slug: 'new-release', status: 'published', publishedDate: '2026-12-23' },
  { slug: 'removed-draft', status: 'draft', publishedDate: '2026-12-23' }
];

test('authoritative generation adds publications and removes drafts deterministically', () => {
  const generated = updateBlogSitemap(shell, articles);
  assert.match(generated, /\/blog\/new-release/);
  assert.doesNotMatch(generated, /\/blog\/removed-draft/);
  assert.equal(updateBlogSitemap(generated, articles), generated);
  validateSitemap(generated, articles);
});

test('integrity validation rejects duplicate canonical URLs', () => {
  const duplicate = shell.replace('</urlset>', '<url><loc>https://www.caissa-chess.org/tools/polyglot-reader</loc></url></urlset>');
  assert.throws(() => validateSitemap(duplicate, []), /Duplicate sitemap URL/);
});

test('repository sitemap, served copy, rewrite, and packaging manifest stay in parity', () => {
  const result = spawnSync(process.execPath, ['scripts/sitemap-integrity.mjs'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Sitemap artifacts verified/);
});
