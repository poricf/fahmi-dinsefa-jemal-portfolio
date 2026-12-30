import { BlogPost } from './types';

// Pure helpers for the "Learning Rust" markdown series, shared by the site
// (rustSeries.ts, via Vite) and the build-time prerender (scripts/prerender.ts, via fs).
//
// Each content/blog/learning-rust-part-N.md starts with:
//   ---
//   title: Learning Rust: Part N - Something
//   summary: One or two sentences for the blog list
//   tags: Rust, Foo, Bar
//   ---
// Dates (weekly from Part 3), reading time and prev/next links are derived.

const FIRST_PART = 3;
const FIRST_DATE = Date.UTC(2025, 2, 7); // Part 3: Fri, Mar 7, 2025
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const WORDS_PER_MINUTE = 200;
const PART_2 = { id: 'learning-rust-part-2', title: 'Learning Rust: Part 2 - The Borrow Checker Wars' };

export const SERIES_FILE = /learning-rust-part-(\d+)\.md$/;

const formatDate = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const parseFrontMatter = (raw: string) => {
  const text = raw.replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  const meta: Record<string, string> = {};
  if (!match) return { meta, body: text.trim() };
  for (const line of match[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(match[0].length).trim() };
};

export const readTimeFor = (text: string) =>
  `${Math.max(1, Math.round(text.split(/\s+/).length / WORDS_PER_MINUTE))} min`;

/** Builds the series from { filePath: rawMarkdown }, newest first. */
export const buildRustSeries = (files: Record<string, string>): BlogPost[] => {
  const parts = Object.entries(files)
    .map(([path, raw]) => {
      const part = Number(path.match(SERIES_FILE)?.[1]);
      const { meta, body } = parseFrontMatter(raw);
      return {
        part,
        id: `learning-rust-part-${part}`,
        title: meta.title || `Learning Rust: Part ${part}`,
        summary: meta.summary || '',
        tags: (meta.tags || 'Rust').split(',').map((t) => t.trim()).filter(Boolean),
        date: formatDate(FIRST_DATE + (part - FIRST_PART) * WEEK_MS),
        readTime: readTimeFor(body),
        content: body,
      };
    })
    .filter((p) => Number.isFinite(p.part) && p.part >= FIRST_PART)
    .sort((a, b) => a.part - b.part);

  return parts
    .map(({ part, ...post }, i) => ({
      ...post,
      category: 'Rust',
      likes: 0,
      prevPost: i === 0 ? PART_2 : { id: parts[i - 1].id, title: parts[i - 1].title },
      nextPost: parts[i + 1] ? { id: parts[i + 1].id, title: parts[i + 1].title } : undefined,
    }))
    .reverse();
};

// System design series: content/blog/system-design/<slug>.md with front-matter
//   title, summary, tags, date (e.g. Nov 13, 2026), order (1, 2, ...)
export const SYSTEM_DESIGN_FILE = /system-design\/([a-z0-9-]+)\.md$/;

// Backend 101: content/blog/backend-101.md (the outline) and backend-101-<slug>.md
// for each part, with the same front-matter as system design posts
export const BACKEND_FILE = /(backend-101(?:-[a-z0-9-]+)?)\.md$/;

const buildOrderedSeries = (
  files: Record<string, string>,
  pattern: RegExp,
  idPrefix: string,
  category: string
): BlogPost[] => {
  const posts = Object.entries(files)
    .filter(([path]) => pattern.test(path))
    .map(([path, raw]) => {
      const slug = path.match(pattern)?.[1];
      const { meta, body } = parseFrontMatter(raw);
      return {
        order: Number(meta.order) || 0,
        id: `${idPrefix}${slug}`,
        title: meta.title || slug || '',
        summary: meta.summary || '',
        tags: (meta.tags || category).split(',').map((t) => t.trim()).filter(Boolean),
        date: meta.date || '',
        readTime: readTimeFor(body),
        content: body,
      };
    })
    .sort((a, b) => a.order - b.order);
  return posts.map(({ order, ...post }, i) => ({
    ...post,
    category,
    likes: 0,
    prevPost: posts[i - 1] ? { id: posts[i - 1].id, title: posts[i - 1].title } : undefined,
    nextPost: posts[i + 1] ? { id: posts[i + 1].id, title: posts[i + 1].title } : undefined,
  }));
};

export const buildSystemDesignSeries = (files: Record<string, string>) =>
  buildOrderedSeries(files, SYSTEM_DESIGN_FILE, 'system-design-', 'System Design');

export const buildBackendSeries = (files: Record<string, string>) =>
  buildOrderedSeries(files, BACKEND_FILE, '', 'Backend');

const parseBlogDate = (date: string) => Date.parse(date) || 0;

/** Every post on the blog, newest first. `discordBody` is the full case-study markdown. */
export const assembleBlog = (basePosts: BlogPost[], series: BlogPost[], discordBody: string): BlogPost[] =>
  [
    ...series,
    ...basePosts.map((p) => (p.id === 'discord-migration-thoughts' ? { ...p, content: discordBody } : p)),
  ].sort((a, b) => parseBlogDate(b.date) - parseBlogDate(a.date));
