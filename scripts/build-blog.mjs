import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { updateBlogSitemap } from './sitemap-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const write = (relative, value) => fs.writeFileSync(path.join(root, relative), value);
const registry = JSON.parse(read('data/blog-articles.json'));
const schema = JSON.parse(read('data/blog-article.schema.json'));
const origin = 'https://www.caissa-chess.org';
const published = registry.articles.filter(article => article.status === 'published');
const drafts = registry.articles.filter(article => article.status === 'draft');
const buildDraftPreviews = process.argv.includes('--drafts');
const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));
const renderInline = value => {
  const source = String(value);
  const linkPattern = /\[([^\]]+)\]\((\/(?:[a-z0-9][a-z0-9/-]*)?|https:\/\/[^\s)]+)\)/gi;
  let output = '';
  let cursor = 0;
  for (const match of source.matchAll(linkPattern)) {
    output += escape(source.slice(cursor, match.index));
    const rel = match[2].startsWith('https://') ? ' rel="noopener"' : '';
    output += `<a href="${escape(match[2])}"${rel}>${escape(match[1])}</a>`;
    cursor = match.index + match[0].length;
  }
  return output + escape(source.slice(cursor));
};
const isoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const displayDate = (value, language = 'en') => new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));

function validate() {
  const slugs = new Set();
  for (const article of registry.articles) {
    for (const field of schema.required) {
      if (!Object.hasOwn(article, field)) throw new Error(`${article.slug || 'Article'} lacks required field: ${field}`);
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug)) throw new Error(`Invalid slug: ${article.slug}`);
    if (slugs.has(article.slug)) throw new Error(`Duplicate slug: ${article.slug}`);
    if (Object.hasOwn(article, 'language') && !['en', 'es'].includes(article.language)) throw new Error(`Invalid language: ${article.slug}`);
    if (article.author !== 'CAISSA Chess Editorial') throw new Error(`Invalid author: ${article.slug}`);
    if (!isoDate(article.publishedDate) || article.modifiedDate && !isoDate(article.modifiedDate)) throw new Error(`Invalid date: ${article.slug}`);
    if (!Array.isArray(article.body) || article.body.length < 3) throw new Error(`Article body is too thin: ${article.slug}`);
    if (!article.body.some(section => section.subheading)) throw new Error(`Article needs at least one H3: ${article.slug}`);
    if (article.faq && (!Array.isArray(article.faq) || !article.faq.length ||
      article.faq.some(item => !item?.question?.trim() || !item?.answer?.trim()))) {
      throw new Error('Incomplete FAQ for ' + article.slug);
    }
    if (article.comparison) {
      const { caption, columns, rows } = article.comparison;
      if (!caption?.trim() || !Array.isArray(columns) || columns.length < 2 || !Array.isArray(rows) ||
          !rows.length || rows.some(row => !Array.isArray(row) || row.length !== columns.length)) {
        throw new Error('Invalid comparison table for ' + article.slug);
      }
    }
    if (!article.featuredImage.startsWith('/') || !article.relatedCaissaRoute.startsWith('/')) throw new Error(`Routes must be site-relative: ${article.slug}`);
    if (!Number.isInteger(article.featuredImageWidth) || !Number.isInteger(article.featuredImageHeight)) throw new Error(`Image dimensions are required: ${article.slug}`);
  }
}

function articleCard(article, featured = false) {
  return `<article class="blog-card${featured ? ' blog-card-featured' : ''}"${article.language ? ` lang="${escape(article.language)}"` : ''}>
    <img src="${escape(article.featuredImage)}" alt="${escape(article.featuredImageAlt)}" width="${article.featuredImageWidth}" height="${article.featuredImageHeight}" loading="${featured ? 'eager' : 'lazy'}" decoding="async">
    <div class="blog-card-copy">
      <p class="blog-card-meta"><span>${escape(article.category)}</span> · <time datetime="${article.publishedDate}">${displayDate(article.publishedDate, article.language)}</time></p>
      <h3><a href="/blog/${article.slug}">${escape(article.title)}</a></h3>
      <p>${escape(article.excerpt)}</p>
    </div>
  </article>`;
}

function renderIndex() {
  let html = read('blog/index.html');
  const featured = published[0]
    ? articleCard(published[0], true)
    : `<div class="blog-empty"><i class="fas fa-feather-pointed" aria-hidden="true"></i><h3>Editorial stories are on the way</h3><p>We are preparing original, carefully reviewed articles. Until then, explore the chess tools already available on CAISSA.</p></div>`;
  const recentArticles = published.slice(1);
  const recent = recentArticles.length
    ? `<div class="blog-grid">${recentArticles.map(article => articleCard(article)).join('')}</div>`
    : '<p class="blog-empty-inline">No articles have been published yet.</p>';
  html = html.replace(/<!-- BLOG_FEATURED_START -->[\s\S]*?<!-- BLOG_FEATURED_END -->/, `<!-- BLOG_FEATURED_START -->\n${featured}\n        <!-- BLOG_FEATURED_END -->`);
  html = html.replace(/<!-- BLOG_RECENT_START -->[\s\S]*?<!-- BLOG_RECENT_END -->/, `<!-- BLOG_RECENT_START -->\n${recent}\n        <!-- BLOG_RECENT_END -->`);
  write('blog/index.html', html);
}

function renderArticle(article, { preview = false } = {}) {
  const language = article.language || 'en';
  const es = language === 'es';
  const canonical = `${origin}/blog/${article.slug}`;
  const related = article.relatedArticleSlugs.map(slug => published.find(candidate => candidate.slug === slug)).filter(Boolean);
  const introduction = (article.introduction || []).map(paragraph => `<p>${renderInline(paragraph)}</p>`).join('');
  const table = article.comparison;
  const comparison = table ? `<div class="blog-comparison" role="region" tabindex="0" aria-label="${escape(table.caption)}">
    <table><caption>${escape(table.caption)}</caption>
    <thead><tr>${table.columns.map(label => `<th scope="col">${escape(label)}</th>`).join('')}</tr></thead>
    <tbody>${table.rows.map(([name, ...cells]) => `<tr><th scope="row">${escape(name)}</th>${cells.map(cell => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';
  const faqHtml = article.faq ? `<section class="blog-faq"><h2>${es ? 'Preguntas frecuentes' : 'Frequently asked questions'}</h2>${article.faq.map(({question, answer}) =>
    `<details><summary>${escape(question)}</summary><p>${escape(answer)}</p></details>`).join('')}</section>` : '';
  const faqData = article.faq ? {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: article.faq.map(({question, answer}) => ({
      '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer }
    }))
  } : null;
  const faqScript = faqData ? `<script type="application/ld+json">${JSON.stringify(faqData).replace(/</g, '\\u003c')}</script>` : '';
  const sections = article.body.map(section => {
    const orderedList = section.orderedList?.length
      ? `<ol>${section.orderedList.map(item => `<li>${renderInline(item)}</li>`).join('')}</ol>`
      : '';
    return `<section><h2>${escape(section.heading)}</h2>${section.subheading ? `<h3>${escape(section.subheading)}</h3>` : ''}${section.paragraphs.map(paragraph => `<p>${renderInline(paragraph)}</p>`).join('')}${orderedList}</section>`;
  }).join('');
  const modified = article.modifiedDate
    ? `<span>${es ? 'Última actualización' : 'Last updated'} <time datetime="${article.modifiedDate}">${displayDate(article.modifiedDate, language)}</time></span>` : '';
  const relatedHtml = related.length ? `<section class="blog-related"><h2>Related articles</h2><ul>${related.map(item => `<li><a href="/blog/${item.slug}">${escape(item.title)}</a></li>`).join('')}</ul></section>` : '';
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'BlogPosting', headline: article.title,
    description: article.description, image: `${origin}${article.featuredImage}`, datePublished: article.publishedDate,
    dateModified: article.modifiedDate || article.publishedDate, mainEntityOfPage: canonical,
    ...(article.language ? { inLanguage: language } : {}),
    articleSection: article.category, keywords: article.tags.join(', '),
    author: { '@type': 'Organization', name: article.author },
    publisher: { '@type': 'Organization', name: 'CAISSA Chess', url: `${origin}/` }
  };
  const breadcrumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'CAISSA Chess', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blog` },
      { '@type': 'ListItem', position: 3, name: article.title, item: canonical }
    ]
  };
  const cta = article.ctaHeading && article.ctaText && article.ctaLabel
    ? `<aside class="blog-cta"><h2>${escape(article.ctaHeading)}</h2><p>${renderInline(article.ctaText)}</p><a class="blog-cta-button" href="${escape(article.relatedCaissaRoute)}">${escape(article.ctaLabel)}</a></aside>`
    : `<aside class="blog-cta"><h2>Continue with CAISSA Chess</h2><p>Learn more <a href="${escape(article.relatedCaissaRoute)}">about CAISSA Chess</a>, or put your own ideas into practice over the board.</p><a class="blog-cta-button" href="${origin}/">Explore CAISSA Chess</a></aside>`;
  const featuredImageClass = article.featuredImageClass ? ` class="${escape(article.featuredImageClass)}"` : '';
  const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${preview ? '[DRAFT] ' : ''}${escape(article.seoTitle)}</title><meta name="description" content="${escape(article.description)}"><meta name="author" content="${escape(article.author)}"><meta name="robots" content="${preview ? 'noindex, nofollow, noarchive' : 'index, follow'}"><link rel="canonical" href="${canonical}">
  ${es ? '<meta property="og:locale" content="es_US">' : ''}<meta property="og:type" content="article"><meta property="og:url" content="${canonical}"><meta property="og:title" content="${escape(article.title)}"><meta property="og:description" content="${escape(article.description)}"><meta property="og:image" content="${origin}${escape(article.featuredImage)}"><meta property="og:image:alt" content="${escape(article.featuredImageAlt)}">
  <meta property="article:published_time" content="${article.publishedDate}"><meta property="article:modified_time" content="${article.modifiedDate || article.publishedDate}"><meta property="article:section" content="${escape(article.category)}">${article.tags.map(tag => `<meta property="article:tag" content="${escape(tag)}">`).join('')}
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escape(article.title)}"><meta name="twitter:description" content="${escape(article.description)}"><meta name="twitter:image" content="${origin}${escape(article.featuredImage)}">
  <link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/styles.css?v=2.0.16"><link rel="stylesheet" href="/css/caissa-standalone-sidebar.css?v=1.0.1"><link rel="stylesheet" href="/css/blog.css?v=${table || article.faq ? '1.1.0' : '1.0.0'}"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" crossorigin="anonymous" referrerpolicy="no-referrer">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script><script type="application/ld+json">${JSON.stringify(breadcrumbs)}</script>${faqScript}<script src="/js/caissa-vercel-analytics.js?v=1.0.0" defer></script></head>
  <body>${preview ? '<div style="position:sticky;top:0;z-index:1000;padding:.65rem 1rem;background:#8a4b08;color:#fff;text-align:center;font:700 .85rem/1.2 system-ui,sans-serif;letter-spacing:.08em">EDITORIAL DRAFT — NOT PUBLISHED</div>' : ''}<div class="caissa-standalone-layout"><div data-caissa-standalone-sidebar data-active="blog"></div><main class="blog-shell blog-article-shell">
  <nav class="blog-breadcrumbs" aria-label="${es ? 'Ruta de navegación' : 'Breadcrumb'}"><ol><li><a href="/">CAISSA Chess</a></li><li><a href="/blog">Blog</a></li><li aria-current="page">${escape(article.title)}</li></ol></nav>
  <article${article.language ? ` lang="${language}"` : ''}><header class="blog-article-header"><p class="blog-kicker">${escape(article.category)}</p><h1>${escape(article.title)}</h1><p class="blog-deck">${escape(article.excerpt)}</p><div class="blog-byline"><span>${es ? 'Por' : 'By'} ${escape(article.author)}</span><span>${es ? 'Publicado el' : 'Published'} <time datetime="${article.publishedDate}">${displayDate(article.publishedDate, language)}</time></span>${modified}</div><img${featuredImageClass} src="${escape(article.featuredImage)}" alt="${escape(article.featuredImageAlt)}" width="${article.featuredImageWidth}" height="${article.featuredImageHeight}" decoding="async"></header>
  <div class="blog-prose">${introduction}${comparison}${sections}${faqHtml}${cta}${relatedHtml}</div></article>
  <footer class="blog-footer"><p>&copy; 2026 CAISSA Chess.</p><p><a href="/blog">${es ? 'Volver al blog' : 'Back to the blog'}</a></p></footer></main></div><script src="/js/caissa-i18n.js?v=1.0.0"></script><script src="/js/caissa-primary-navigation.js?v=1.22.0"></script><script src="/js/caissa-standalone-sidebar.js?v=1.1.0"></script></body></html>`;
  const directory = preview
    ? path.join(root, 'docs', 'editorial-previews', article.slug)
    : path.join(root, 'blog', article.slug);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.html'), html);
}

function updateSitemap() {
  const source = read('public/sitemap.xml');
  write('public/sitemap.xml', updateBlogSitemap(source, registry.articles));
}

validate();
if (buildDraftPreviews) {
  for (const article of drafts) renderArticle(article, { preview: true });
  console.log(`Built ${drafts.length} CAISSA editorial draft preview(s).`);
} else {
  renderIndex();
  for (const article of published) renderArticle(article);
  updateSitemap();
  const generated = spawnSync(process.execPath, ['scripts/build-lichess-presentation.mjs'], { cwd: root, stdio: 'inherit' });
  if (generated.status !== 0) throw new Error('Unable to regenerate served Lichess/sitemap presentation artifacts.');
  console.log(`Built CAISSA blog with ${published.length} published article(s).`);
}
