import { blogPosts } from './data';
import { BlogPost } from './types';
import { assembleBlog, buildBackendSeries, buildRustSeries, buildSystemDesignSeries } from './blogSeries';
import discordBody from './content/blog/discord-migration-thoughts.md?raw';

// Vite inlines every series part at build time; adding a part is just adding
// content/blog/learning-rust-part-N.md (see blogSeries.ts for the format).
const files = import.meta.glob('./content/blog/learning-rust-part-*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const systemDesignFiles = import.meta.glob('./content/blog/system-design/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const backendFiles = import.meta.glob('./content/blog/backend-101*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Every blog post, newest first. */
export const allPosts: BlogPost[] = assembleBlog(
  blogPosts,
  [...buildRustSeries(files), ...buildSystemDesignSeries(systemDesignFiles), ...buildBackendSeries(backendFiles)],
  discordBody
);

export const findPost = (id: string) => allPosts.find((p) => p.id === id);
