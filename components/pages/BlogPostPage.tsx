import React from 'react';
import { Link } from 'wouter';
import { findPost } from '../../rustSeries';
import { SinglePostTemplate } from '../sections/BlogSection';
import { PageShell } from './PageShell';
import { useSeo, SITE_URL, SITE_NAME } from '../../seo';

export const BlogPostPage: React.FC<{ params: { slug: string } }> = ({ params }) => {
  const post = findPost(params.slug);

  useSeo(
    post
      ? {
          title: `${post.title} — ${SITE_NAME}`,
          description: post.summary,
          path: `/blog/${post.id}`,
          type: 'article',
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'BlogPosting',
            headline: post.title,
            description: post.summary,
            datePublished: new Date(post.date).toISOString().slice(0, 10),
            author: { '@type': 'Person', name: SITE_NAME, url: SITE_URL },
            url: `${SITE_URL}/blog/${post.id}`,
            keywords: post.tags.join(', '),
          },
        }
      : { title: `Post not found — ${SITE_NAME}`, description: 'This blog post does not exist.', path: '/blog' }
  );

  if (!post) {
    return (
      <PageShell>
        <div className="max-w-xl mx-auto px-6 py-32 text-center">
          <p className="font-mono text-sm text-zinc-500 mb-6">That post doesn't exist.</p>
          <Link href="/blog" className="text-signal hover:underline text-sm">Browse all posts →</Link>
        </div>
      </PageShell>
    );
  }

  // The reader is a full-screen view with its own close/back controls
  return <SinglePostTemplate key={post.id} post={post} />;
};
