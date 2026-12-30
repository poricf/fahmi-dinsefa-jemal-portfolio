import React from 'react';
import { BlogSection } from '../sections/BlogSection';
import { PageShell } from './PageShell';
import { useSeo, SITE_URL, SITE_NAME } from '../../seo';

export const BlogPage: React.FC = () => {
  useSeo({
    title: `Blog — ${SITE_NAME}`,
    description:
      "Fahmi Dinsefa's technical blog: a weekly Learning Rust series from first steps to building AxumPress, plus systems design case studies.",
    path: '/blog',
    jsonLd: { '@context': 'https://schema.org', '@type': 'Blog', name: `${SITE_NAME} — Blog`, url: `${SITE_URL}/blog` },
  });

  return (
    <PageShell>
      <div className="max-w-4xl mx-auto px-5 md:px-6 py-10 md:py-20">
        <div className="mb-8 md:mb-12 flex items-center gap-4 opacity-50">
          <div className="h-px bg-zinc-800 w-16"></div>
          <span className="font-mono text-xs uppercase tracking-widest text-zinc-400">Technical Blog</span>
        </div>
        <BlogSection />
      </div>
    </PageShell>
  );
};
