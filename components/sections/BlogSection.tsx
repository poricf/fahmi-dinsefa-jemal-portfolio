import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { allPosts } from '../../rustSeries';
import { BlogPost } from '../../types';
import { ArrowLeft, BookOpen, Search, X, Clock, Calendar, Hash, ChevronRight, AlignLeft, Terminal, Heart } from 'lucide-react';

// --- Utility: Generate ID from text ---
const generateId = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

// --- Inline markdown: escape HTML first, then apply `code`, **bold**, [links](url) ---
const inlineFormat = (text: string): string => {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  // Pull code spans out first so ** or [] inside them stay literal
  const codeSpans: string[] = [];
  const withoutCode = escaped.replace(/`([^`]+)`/g, (_, code) => {
    codeSpans.push(code);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  return withoutCode
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-signal font-semibold">$1</strong>')
    .replace(/\[(.+?)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="text-signal underline hover:text-white transition-colors">$1</a>')
    // Links to other pages on this site (e.g. /blog/...) open in place
    .replace(/\[(.+?)\]\((\/[^)\s]*)\)/g, '<a href="$2" class="text-signal underline hover:text-white transition-colors">$1</a>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) =>
      `<code class="font-mono text-[0.85em] bg-zinc-800 text-signal px-1.5 py-0.5 rounded border border-zinc-700">${codeSpans[Number(i)]}</code>`
    );
};

// --- Dracula Theme Colors ---
const DRACULA = {
  bg: '#282a36',
  currentLine: '#44475a',
  foreground: '#f8f8f2',
  comment: '#6272a4',
  cyan: '#8be9fd',
  green: '#50fa7b',
  orange: '#ffb86c',
  pink: '#ff79c6',
  purple: '#bd93f9',
  red: '#ff5555',
  yellow: '#f1fa8c',
};

// --- Syntax Highlighter Component ---
const DraculaHighlighter: React.FC<{ code: string; language: string }> = ({ code, language }) => {
  const highlightCode = (input: string) => {
    if (!input) return null;
    const stringRegex = /(".*?")/g;
    const keywordRegex = /\b(fn|let|mut|if|else|return|pub|use|mod|struct|impl|match|for|in|while|loop|const)\b/g;
    const typeRegex = /\b(i32|u64|f64|bool|String|Option|Result|Vec|&str|u8|usize|u32)\b/g;
    const functionCallRegex = /\b([a-zA-Z0-9_]+)(?=\()/g;
    const macroRegex = /\b([a-zA-Z0-9_]+!)/g;

    return input.split('\n').map((line, i) => {
      let styledLine = line
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

      if (styledLine.trim().startsWith('//')) {
         return <div key={i} style={{ color: DRACULA.comment }}>{styledLine}</div>;
      }

      styledLine = styledLine.replace(stringRegex, `<span style="color: ${DRACULA.yellow}">$1</span>`);
      styledLine = styledLine.replace(macroRegex, `<span style="color: ${DRACULA.pink}">$1</span>`);
      styledLine = styledLine.replace(keywordRegex, `<span style="color: ${DRACULA.pink}">$1</span>`);
      styledLine = styledLine.replace(typeRegex, `<span style="color: ${DRACULA.cyan}">$1</span>`);
      styledLine = styledLine.replace(functionCallRegex, (match) => {
         return `<span style="color: ${DRACULA.green}">${match}</span>`;
      });

      return <div key={i} dangerouslySetInnerHTML={{ __html: styledLine }} />;
    });
  };

  return (
    <div className="my-6 -mx-5 md:mx-0 md:rounded-md overflow-hidden border-y md:border-x border-zinc-700 shadow-2xl">
      <div className="bg-[#21222c] px-4 py-2 flex items-center gap-2 border-b border-[#6272a4]/30">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-[#ff5555]"></div>
          <div className="w-3 h-3 rounded-full bg-[#f1fa8c]"></div>
          <div className="w-3 h-3 rounded-full bg-[#50fa7b]"></div>
        </div>
        <span className="ml-2 font-mono text-xs text-[#6272a4]">{language}</span>
      </div>
      <pre 
        className="p-4 overflow-x-auto text-[13px] md:text-base font-mono leading-relaxed" 
        style={{ backgroundColor: DRACULA.bg, color: DRACULA.foreground }}
      >
        <code>{highlightCode(code)}</code>
      </pre>
    </div>
  );
};

// --- Markdown Renderer ---
const MarkdownRenderer: React.FC<{ content: string }> = ({ content }) => {
  const parts = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-4 text-base md:text-lg leading-relaxed text-zinc-300 [overflow-wrap:anywhere]">
      {parts.map((part, index) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const lines = part.split('\n');
          const language = lines[0].replace('```', '').trim() || 'text';
          const code = lines.slice(1, -1).join('\n');
          return <DraculaHighlighter key={index} code={code} language={language} />;
        }

        const lines = part.split('\n');
        return lines.map((line, lineIndex) => {
           const trimmed = line.trim();
           if (!trimmed) return <div key={`${index}-${lineIndex}`} className="h-2"></div>;

           if (line.startsWith('# ')) {
             const text = line.replace('# ', '');
             const id = generateId(text);
             return (
               <h3 id={id} key={`${index}-${lineIndex}`} className="text-xl md:text-2xl text-white font-medium mt-10 md:mt-12 mb-4 md:mb-6 block border-l-2 border-signal pl-4 scroll-mt-32">
                 {text}
               </h3>
             );
           }
           
           if (line.startsWith('## ')) {
             return (
               <h4 key={`${index}-${lineIndex}`} className="text-lg md:text-xl text-zinc-100 font-medium mt-8 mb-4"
                 dangerouslySetInnerHTML={{ __html: inlineFormat(line.replace('## ', '')) }} />
             );
           }

           // ![alt](/path.png) on its own line
           const image = trimmed.match(/^!\[(.*?)\]\((\/[^)\s]+|https:\/\/[^)\s]+)\)$/);
           if (image) {
             // Architecture diagrams are ~1000px wide: shrunk to a phone their labels are
             // unreadable, so on small screens they keep their size and scroll sideways.
             const isDiagram = image[2].startsWith('/blog/diagrams/');
             return (
               <figure key={`${index}-${lineIndex}`} className="my-8">
                 <div className={isDiagram ? '-mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto md:overflow-visible' : undefined}>
                   <a href={image[2]} target="_blank" rel="noreferrer" title="Open full size" className={isDiagram ? 'block w-[820px] md:w-auto' : 'block'}><img src={image[2]} alt={image[1]} loading="lazy" className="w-full rounded-sm border border-zinc-800 hover:border-zinc-600 transition-colors" /></a>
                 </div>
                 {isDiagram && <p aria-hidden="true" className="md:hidden mt-2 text-center font-mono text-[11px] text-zinc-500">← swipe the diagram, tap to open →</p>}
                 {image[1] && <figcaption className="mt-2 text-center font-mono text-xs text-zinc-500">{image[1]}</figcaption>}
               </figure>
             );
           }

           if (trimmed.startsWith('- ')) {
              const text = trimmed.replace('- ', '');
              return (
                <div key={`${index}-${lineIndex}`} className="flex items-start gap-3 ml-1 md:ml-4 mb-2">
                  <span className="text-signal mt-2.5 w-1.5 h-1.5 rounded-full bg-signal shrink-0"></span>
                  <p dangerouslySetInnerHTML={{ __html: inlineFormat(text) }} />
                </div>
              );
           }
           
           // Ordered list rough detection
           if (/^\d+\.\s/.test(trimmed)) {
               return (
                  <div key={`${index}-${lineIndex}`} className="flex items-start gap-3 ml-1 md:ml-4 mb-2">
                     <span className="shrink-0 font-mono text-signal text-sm mt-1">{trimmed.split('.')[0]}.</span>
                     <p dangerouslySetInnerHTML={{ __html: inlineFormat(trimmed.replace(/^\d+\.\s/, '')) }} />
                  </div>
               )
           }

           if (line.startsWith('> ')) {
             return (
                 <blockquote key={`${index}-${lineIndex}`} className="border-l-4 border-signal pl-4 py-2 my-6 italic text-zinc-400 bg-zinc-900/30 rounded-r-lg"
                     dangerouslySetInnerHTML={{ __html: inlineFormat(line.replace('> ', '')) }} />
             )
           }

           return (
             <p key={`${index}-${lineIndex}`} className="mb-4" dangerouslySetInnerHTML={{ __html: inlineFormat(line) }} />
           );
        });
      })}
    </div>
  );
};

// --- Table of Contents Component ---
const TableOfContents: React.FC<{ content: string }> = ({ content }) => {
    const headers = content.split('\n')
        .filter(line => line.startsWith('# '))
        .map(line => line.replace('# ', ''));

    if (headers.length === 0) return null;

    const handleScrollTo = (e: React.MouseEvent, id: string) => {
        e.preventDefault();
        const element = document.getElementById(id);
        if (element) {
            element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    return (
        <div className="hidden lg:block sticky top-24 w-64 shrink-0 animate-in fade-in slide-in-from-right-8 duration-700 delay-300">
            <div className="bg-void-surface/50 border border-void-border p-5 rounded-sm backdrop-blur-sm">
                <div className="flex items-center gap-2 mb-4 text-xs font-mono text-zinc-500 uppercase tracking-widest">
                    <AlignLeft size={14} />
                    <span>On this page</span>
                </div>
                <ul className="space-y-3">
                    {headers.map((header, idx) => (
                        <li key={idx}>
                            <a 
                                href={`#${generateId(header)}`}
                                onClick={(e) => handleScrollTo(e, generateId(header))}
                                className="text-sm text-zinc-400 hover:text-signal transition-colors flex items-center gap-2 group cursor-pointer"
                            >
                                <ChevronRight size={12} className="opacity-0 group-hover:opacity-100 transition-opacity text-signal shrink-0" />
                                <span className="group-hover:translate-x-1 transition-transform duration-200 line-clamp-1">{header}</span>
                            </a>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
};

// --- SINGLE POST TEMPLATE (The "Template") ---
// This component acts as the standalone page for a blog post.
interface SinglePostTemplateProps {
    post: BlogPost;
}

export const SinglePostTemplate: React.FC<SinglePostTemplateProps> = ({ post }) => {
    const [, navigate] = useLocation();

    // Links inside the article are plain HTML; route same-site ones in-app
    const handleArticleClick = (e: React.MouseEvent) => {
        const link = (e.target as HTMLElement).closest('a');
        const href = link?.getAttribute('href');
        if (!link || !href?.startsWith('/') || link.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(href);
    };
    const [scrollProgress, setScrollProgress] = useState(0);

    // Handle Scroll Progress specific to this view
    useEffect(() => {
        const handleScroll = () => {
            const container = document.getElementById('blog-reader-container');
            if (container) {
                const totalHeight = container.scrollHeight - container.clientHeight;
                const progress = (container.scrollTop / totalHeight) * 100;
                setScrollProgress(progress);
            }
        };
        
        const container = document.getElementById('blog-reader-container');
        if (container) {
            container.addEventListener('scroll', handleScroll);
            // Reset to top when post changes
            container.scrollTop = 0;
        }
        return () => container?.removeEventListener('scroll', handleScroll);
    }, [post]);

    // Lock background scroll when reading a post
    useEffect(() => {
        const originalOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = originalOverflow;
        };
    }, []);


    return (
        <div id="blog-reader-container" className="fixed inset-0 z-[100] bg-void overflow-y-auto overflow-x-hidden bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-zinc-900 via-void to-void scroll-smooth">
            {/* Reading Progress Bar */}
            <div className="fixed top-0 left-0 h-1 bg-signal z-[110] transition-all duration-150" style={{ width: `${scrollProgress}%` }}></div>

            {/* Mobile: a slim bar, so nothing floats over the text */}
            <div className="md:hidden sticky top-0 z-[105] h-12 px-5 flex items-center justify-between bg-void/90 backdrop-blur-sm border-b border-void-border">
                <Link href="/blog" className="flex items-center gap-2 py-3 text-xs font-mono text-zinc-400 uppercase tracking-widest">
                    <ArrowLeft size={14} /> Blog
                </Link>
                <Link href="/" className="py-3 text-xs font-mono text-zinc-500 uppercase tracking-widest">Portfolio</Link>
            </div>

            {/* Floating Close Button */}
            <Link 
                href="/blog"
                aria-label="Close and go back to the blog"
                className="hidden md:block fixed top-6 right-6 z-[110] p-2 bg-void/80 backdrop-blur border border-zinc-700 text-zinc-400 hover:text-white hover:border-signal rounded-full transition-all group"
            >
                <X size={24} className="group-hover:rotate-90 transition-transform duration-300" />
            </Link>

            <div className="max-w-7xl mx-auto px-5 md:px-6 py-8 md:py-20">
                {/* Header Area */}
                <div className="max-w-3xl mx-auto mb-10 md:mb-16 page-enter">
                    <Link 
                        href="/blog"
                        className="mb-8 hidden md:inline-flex items-center gap-2 text-xs font-mono text-zinc-500 hover:text-signal transition-colors uppercase tracking-widest group"
                    >
                        <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform" /> 
                        Back to the blog
                    </Link>

                    <div className="flex flex-wrap gap-2 md:gap-4 mb-6">
                        <span className="px-2 py-1 bg-signal/10 border border-signal/20 text-signal text-xs font-mono rounded flex items-center gap-2">
                            <Hash size={12} /> {post.category}
                        </span>
                        <span className="px-2 py-1 bg-zinc-800/50 border border-zinc-800 text-zinc-400 text-xs font-mono rounded flex items-center gap-2">
                            <Calendar size={12} /> {post.date}
                        </span>
                         <span className="px-2 py-1 bg-zinc-800/50 border border-zinc-800 text-zinc-400 text-xs font-mono rounded flex items-center gap-2">
                            <Clock size={12} /> {post.readTime}
                        </span>
                         <span className="px-2 py-1 bg-zinc-800/50 border border-zinc-800 text-red-400 text-xs font-mono rounded flex items-center gap-2">
                            <Heart size={12} fill="currentColor" /> {post.likes}
                        </span>
                    </div>

                    <h1 className="text-3xl md:text-5xl lg:text-6xl font-bold text-white mb-6 leading-[1.15] md:leading-[1.1] tracking-tight [overflow-wrap:anywhere]">
                        {post.title}
                    </h1>
                    
                    <p className="text-lg md:text-xl text-zinc-400 font-light leading-relaxed border-l-2 border-zinc-700 pl-4 md:pl-6">
                        {post.summary}
                    </p>
                </div>

                {/* Content Grid */}
                <div className="flex flex-col lg:flex-row gap-12 max-w-6xl mx-auto">
                    {/* Main Article Content */}
                    <article onClick={handleArticleClick} className="flex-1 w-full min-w-0 max-w-3xl mx-auto animate-in slide-in-from-bottom-8 duration-700 delay-100 pb-16 md:pb-32">
                         <div className="prose prose-invert prose-lg max-w-none">
                            <MarkdownRenderer content={post.content} />
                         </div>

                        {/* Navigation Buttons (Prev / Next) */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-16 pt-12 border-t border-zinc-800">
                          {/* PREVIOUS */}
                          <div className="flex justify-start">
                            {post.prevPost ? (
                              <Link 
                                href={`/blog/${post.prevPost.id}`}
                                className="block group text-left p-5 md:p-6 w-full border border-zinc-800 hover:border-zinc-600 bg-void-surface/30 hover:bg-void-surface rounded-sm transition-all"
                              >
                                <div className="flex items-center gap-2 text-xs font-mono text-zinc-500 mb-3 group-hover:text-signal transition-colors">
                                  <ArrowLeft size={12} /> PREVIOUS
                                </div>
                                <div className="text-zinc-300 group-hover:text-white font-medium text-lg leading-tight">
                                  {post.prevPost.title}
                                </div>
                              </Link>
                            ) : (
                              <div className="hidden md:block"></div>
                            )}
                          </div>

                          {/* NEXT */}
                          <div className="flex justify-end">
                            {post.nextPost ? (
                              <Link 
                                href={`/blog/${post.nextPost.id}`}
                                className="block group text-right p-5 md:p-6 w-full border border-zinc-800 hover:border-zinc-600 bg-void-surface/30 hover:bg-void-surface rounded-sm transition-all"
                              >
                                <div className="flex items-center justify-end gap-2 text-xs font-mono text-zinc-500 mb-3 group-hover:text-signal transition-colors">
                                  NEXT <ArrowLeft size={12} className="rotate-180"/>
                                </div>
                                <div className="text-zinc-300 group-hover:text-white font-medium text-lg leading-tight">
                                  {post.nextPost.title}
                                </div>
                              </Link>
                            ) : (
                              <div className="hidden md:block"></div>
                            )}
                          </div>
                        </div>

                         {/* Article Tags Footer */}
                         <div className="mt-12 flex flex-wrap gap-2">
                            <span className="text-xs font-mono text-zinc-500 mr-2 mt-1">TAGS:</span>
                            {post.tags.map(tag => (
                                <span key={tag} className="text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 px-2 py-1 rounded hover:border-zinc-600 transition-colors cursor-default">
                                    #{tag}
                                </span>
                            ))}
                         </div>
                    </article>

                    {/* Sidebar (TOC) - Only exists in this Template */}
                    <TableOfContents content={post.content} />
                </div>
            </div>
        </div>
    );
};

// --- MAIN BLOG SECTION ---
const PAGE_SIZE = 12;

export const BlogSection: React.FC = () => {
  const posts = allPosts;
  const [filter, setFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  // Only offer categories that actually have posts
  const categories = ['All', ...Array.from(new Set(posts.map((p) => p.category)))];
  
  const filteredPosts = posts.filter(post => {
    const matchesCategory = filter === 'All' || post.category === filter;
    const matchesSearch = post.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          post.summary.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const shownPosts = filteredPosts.slice(0, visibleCount);

  // Filters change the result set, so start from the top of it again
  useEffect(() => setVisibleCount(PAGE_SIZE), [filter, searchQuery]);

  // Otherwise, render the Blog List (Gallery)
  return (
    <div className="max-w-4xl">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 md:mb-12 gap-6 border-b border-zinc-800 pb-6">
        <div className="w-full md:w-auto">
          <h2 className="text-2xl font-light text-white flex items-center gap-3 mb-4">
            <BookOpen size={20} className="text-zinc-600"/>
            The Log
          </h2>
          
          <div className="relative group">
             <Search size={14} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-zinc-500 group-focus-within:text-signal transition-colors"/>
             <input 
              type="text" 
              placeholder="Search thoughts, tutorials, rants..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-void-surface border border-void-border rounded-sm py-3 md:py-2 pl-9 pr-4 text-base md:text-xs text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-signal w-full md:w-64 transition-all"
             />
          </div>
        </div>
        
        <div className="flex flex-wrap gap-2 md:justify-end">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setFilter(cat)}
              className={`px-3 py-3 md:py-1 text-xs md:text-[10px] md:leading-normal font-mono border transition-all rounded-sm uppercase tracking-wider
                ${filter === cat 
                  ? 'border-signal text-signal bg-signal/10' 
                  : 'border-transparent text-zinc-500 hover:text-zinc-300 hover:bg-void-surface'
                }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {filteredPosts.length > 0 ? (
          shownPosts.map((post) => (
            <Link 
              key={post.id} 
              href={`/blog/${post.id}`}
              className="block group relative bg-void-surface border border-void-border p-5 md:p-8 cursor-pointer hover:border-zinc-700 transition-all duration-300 overflow-hidden"
            >
              <div className="absolute top-0 right-0 p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                  <ArrowLeft className="rotate-180 text-signal" size={20} />
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-4">
                <span className="font-mono text-[11px] md:text-[10px] text-signal uppercase tracking-widest border border-signal/20 px-2 py-0.5 rounded-full bg-signal/5">
                    {post.category}
                </span>
                <span className="font-mono text-[11px] md:text-[10px] text-zinc-500 md:text-zinc-600">
                    {post.date} • {post.readTime} read
                </span>
                <span className="flex items-center gap-1 font-mono text-[10px] text-zinc-600 ml-auto group-hover:text-red-400 transition-colors">
                    <Heart size={10} fill="currentColor" /> {post.likes}
                </span>
              </div>
              
              <h3 className="text-xl md:text-2xl font-medium text-zinc-100 group-hover:text-white mb-3 transition-colors">
                {post.title}
              </h3>
              
              <p className="text-sm text-zinc-400 font-light leading-relaxed max-w-2xl mb-4 md:mb-6 group-hover:text-zinc-300 transition-colors">
                {post.summary}
              </p>
              
              <div className="flex flex-wrap gap-2">
                 {post.tags.map(tag => (
                   <span key={tag} className="text-[11px] md:text-[10px] font-mono text-zinc-500 md:text-zinc-600">
                     #{tag}
                   </span>
                 ))}
              </div>
            </Link>
          ))
        ) : (
          <div className="p-8 md:p-16 text-center bg-void-surface border border-dashed border-zinc-800 rounded-sm">
            <p className="text-zinc-500 font-mono text-sm">No posts found.</p>
            <button onClick={() => {setFilter('All'); setSearchQuery('');}} className="mt-4 text-signal text-xs hover:underline">
                Clear filters
            </button>
          </div>
        )}
      </div>

      {filteredPosts.length > shownPosts.length && (
        <button
          onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
          className="mt-8 w-full py-4 border border-dashed border-zinc-800 hover:border-signal text-xs font-mono text-zinc-500 hover:text-signal uppercase tracking-widest transition-colors"
        >
          Show more posts ({filteredPosts.length - shownPosts.length} left)
        </button>
      )}
    </div>
  );
};