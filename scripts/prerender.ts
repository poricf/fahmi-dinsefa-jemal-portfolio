// Build step (runs after `vite build`): writes a static HTML file per page
// with the right <title>, description, canonical, Open Graph and JSON-LD, so
// search engines and link previews (WhatsApp, LinkedIn, X) see real metadata
// without running JavaScript. The React app still takes over in the browser.
//
//   dist/blog.html            -> fahmidinsefa.com/blog
//   dist/blog/<post-id>.html  -> fahmidinsefa.com/blog/<post-id>
//   dist/ama.html             -> fahmidinsefa.com/ama
//   dist/sitemap.xml
import fs from 'node:fs';
import path from 'node:path';
import { blogPosts } from '../data';
import { assembleBlog, BACKEND_FILE, buildBackendSeries, buildRustSeries, buildSystemDesignSeries, SERIES_FILE } from '../blogSeries';
import { SITE_URL, SITE_NAME } from '../seo';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const contentDir = path.join(root, 'content/blog');

const seriesFiles = Object.fromEntries(
  fs
    .readdirSync(contentDir)
    .filter((f) => SERIES_FILE.test(f))
    .map((f) => [f, fs.readFileSync(path.join(contentDir, f), 'utf8')])
);
const backendFiles = Object.fromEntries(
  fs
    .readdirSync(contentDir)
    .filter((f) => BACKEND_FILE.test(f))
    .map((f) => [f, fs.readFileSync(path.join(contentDir, f), 'utf8')])
);
const discordBody = fs.readFileSync(path.join(contentDir, 'discord-migration-thoughts.md'), 'utf8');
const sdDir = path.join(contentDir, 'system-design');
const sdFiles = Object.fromEntries(
  (fs.existsSync(sdDir) ? fs.readdirSync(sdDir) : [])
    .filter((f) => f.endsWith('.md'))
    .map((f) => [`system-design/${f}`, fs.readFileSync(path.join(sdDir, f), 'utf8')])
);
const posts = assembleBlog(blogPosts, [...buildRustSeries(seriesFiles), ...buildSystemDesignSeries(sdFiles), ...buildBackendSeries(backendFiles)], discordBody);

const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const isoDate = (date: string) => new Date(`${date} UTC`).toISOString().slice(0, 10);

interface Page {
  file: string;
  urlPath: string;
  title: string;
  description: string;
  type: 'website' | 'article';
  jsonLd: object;
  lastmod?: string;
}

const render = (page: Page) => {
  const url = `${SITE_URL}${page.urlPath}`;
  const title = escapeHtml(page.title);
  const desc = escapeHtml(page.description);
  const set = (html: string, re: RegExp, value: string) => {
    if (!re.test(html)) throw new Error(`prerender: index.html is missing ${re}`);
    return html.replace(re, value);
  };
  let html = template;
  html = set(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  html = set(html, /<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${desc}" />`);
  html = set(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`);
  html = set(html, /<meta property="og:type" content="[^"]*" \/>/, `<meta property="og:type" content="${page.type}" />`);
  html = set(html, /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${title}" />`);
  html = set(html, /<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${desc}" />`);
  html = set(html, /<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url}" />`);
  html = set(html, /<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${title}" />`);
  html = set(html, /<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${desc}" />`);
  const ld = JSON.stringify(page.jsonLd).replace(/</g, '\\u003c');
  html = html.replace('</head>', `  <script type="application/ld+json" id="page-jsonld">${ld}</script>\n  </head>`);
  const out = path.join(dist, page.file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
};

const author = { '@type': 'Person', name: SITE_NAME, url: SITE_URL };
const pages: Page[] = [
  {
    file: 'blog.html',
    urlPath: '/blog',
    title: `Blog — ${SITE_NAME}`,
    description:
      "Fahmi Dinsefa's blog: Backend 101, notes from learning Rust, and thoughts on Discord's switch from Go to Rust.",
    type: 'website',
    jsonLd: { '@context': 'https://schema.org', '@type': 'Blog', name: `${SITE_NAME} — Blog`, url: `${SITE_URL}/blog`, author },
    lastmod: isoDate(posts[0].date),
  },
  {
    file: 'ama.html',
    urlPath: '/ama',
    title: `Ask Me Anything — ${SITE_NAME}`,
    description: 'Ask Fahmi Dinsefa anything, anonymously: engineering, Rust, competitive programming, careers.',
    type: 'website',
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Ask Me Anything', url: `${SITE_URL}/ama` },
  },
  ...posts.map((post) => ({
    file: `blog/${post.id}.html`,
    urlPath: `/blog/${post.id}`,
    title: `${post.title} — ${SITE_NAME}`,
    description: post.summary,
    type: 'article' as const,
    lastmod: isoDate(post.date),
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.summary,
      datePublished: isoDate(post.date),
      author,
      url: `${SITE_URL}/blog/${post.id}`,
      keywords: post.tags.join(', '),
    },
  })),
];

pages.forEach(render);

const sitemapUrls = [
  { loc: `${SITE_URL}/`, lastmod: undefined as string | undefined, priority: '1.0' },
  ...pages.map((p) => ({ loc: `${SITE_URL}${p.urlPath}`, lastmod: p.lastmod, priority: p.type === 'article' ? '0.7' : '0.8' })),
];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map((u) => `  <url>\n    <loc>${u.loc}</loc>\n${u.lastmod ? `    <lastmod>${u.lastmod}</lastmod>\n` : ''}    <priority>${u.priority}</priority>\n  </url>`)
  .join('\n')}
</urlset>
`;
fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemap);

console.log(`prerender: ${pages.length} pages + sitemap.xml (${sitemapUrls.length} URLs)`);
