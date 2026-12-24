import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

export const PRODUCTION_ORIGIN = 'https://www.caissa-chess.org';
const BLOG_BLOCK = /  <!-- BLOG_ARTICLES_START -->[\s\S]*?<!-- BLOG_ARTICLES_END -->/u;

export function updateBlogSitemap(source, articles) {
  const published = articles.filter(article => article.status === 'published');
  const entries = published.map(article => `  <url><loc>${PRODUCTION_ORIGIN}/blog/${article.slug}</loc><lastmod>${article.modifiedDate || article.publishedDate}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`).join('\n');
  const block = `  <!-- BLOG_ARTICLES_START -->\n${entries}\n  <!-- BLOG_ARTICLES_END -->`;
  if (BLOG_BLOCK.test(source)) return source.replace(BLOG_BLOCK, block);
  return source.replace('</urlset>', `${block}\n</urlset>`);
}

export function validateSitemap(xml, articles) {
  const locations = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(match => match[1]);
  if (!locations.length) throw new Error('Sitemap contains no URLs.');
  const duplicates = locations.filter((value, index) => locations.indexOf(value) !== index);
  if (duplicates.length) throw new Error(`Duplicate sitemap URL: ${duplicates[0]}`);
  for (const location of locations) {
    const url = new URL(location);
    if (url.origin !== PRODUCTION_ORIGIN || url.search || url.hash) throw new Error(`Non-canonical sitemap URL: ${location}`);
  }
  for (const article of articles) {
    const url = `${PRODUCTION_ORIGIN}/blog/${article.slug}`;
    if (article.status === 'published' && !locations.includes(url)) throw new Error(`Published article missing from sitemap: ${article.slug}`);
    if (article.status !== 'published' && locations.includes(url)) throw new Error(`Unpublished article appears in sitemap: ${article.slug}`);
  }
  if (!locations.includes(`${PRODUCTION_ORIGIN}/tools/polyglot-reader`)) throw new Error('Polyglot Reader is missing from the sitemap.');
  for (const fragment of ['/api/', '/docs/', '/editorial-previews/', '/signin', '/signup', '/profile', '/account']) {
    if (locations.some(location => new URL(location).pathname.startsWith(fragment))) throw new Error(`Private or preview route appears in sitemap: ${fragment}`);
  }
  return locations;
}

export async function checkRepositoryArtifacts(root) {
  const read = relative => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/gu, '\n');
  const registry = JSON.parse(read('data/blog-articles.json'));
  const sitemap = read('public/sitemap.xml');
  const expected = updateBlogSitemap(sitemap, registry.articles);
  if (expected !== sitemap) throw new Error('Authoritative sitemap blog block is stale. Run npm run build:blog.');
  validateSitemap(sitemap, registry.articles);
  const generatedUrl = `${pathToFileURL(path.join(root, 'api/_lib/lichess-presentation-documents.js')).href}?integrity=${Date.now()}`;
  const generated = await import(generatedUrl);
  if (generated.sitemapDocument.replace(/\r\n/gu, '\n') !== sitemap) {
    throw new Error('Served Lichess sitemap copy diverges from public/sitemap.xml. Run npm run build:blog.');
  }
  const vercel = JSON.parse(read('vercel.json'));
  if (!vercel.rewrites.some(rule => rule.source === '/sitemap.xml' && rule.destination === '/public/sitemap.xml')) {
    throw new Error('Canonical sitemap rewrite is missing.');
  }
  const packaging = read('.vercelignore');
  for (const required of ['!/public/sitemap.xml', '!/api/_lib/lichess-presentation-documents.js']) {
    if (!packaging.includes(required)) throw new Error(`Deployment manifest omits ${required}.`);
  }
  return { urlCount: validateSitemap(sitemap, registry.articles).length };
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = await checkRepositoryArtifacts(root);
  console.log(`Sitemap artifacts verified: ${result.urlCount} unique canonical URLs.`);
}
