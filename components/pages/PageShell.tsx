import React, { useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowLeft } from 'lucide-react';

// Layout for the standalone pages (blog, AMA): a slim top bar with a way back
// to the portfolio, and the page content sliding in underneath.
const tabs = [
  { href: '/blog', label: 'Blog' },
  { href: '/ama', label: 'AMA' },
];

export const PageShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [location] = useLocation();

  // A new page starts at the top, not wherever the last one was scrolled to
  // (braces matter: newer browsers return a Promise from scrollTo, which React would call as a cleanup)
  useEffect(() => { window.scrollTo(0, 0); }, [location]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="fixed top-0 inset-x-0 h-14 z-50 border-b border-void-border bg-void/80 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto h-full px-5 md:px-6 flex items-center justify-between">
          <Link
            href="/"
            className="group flex items-center gap-3 py-3 font-mono text-xs uppercase tracking-widest text-zinc-400 hover:text-signal transition-colors"
          >
            <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform" />
            <span className="hidden sm:inline">Back to portfolio</span>
            <span className="sm:hidden">Portfolio</span>
          </Link>
          <nav className="flex items-center gap-1">
            {tabs.map((tab) => {
              const active = location === tab.href || location.startsWith(`${tab.href}/`);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3 py-3 md:py-1.5 font-mono text-xs uppercase tracking-widest rounded-sm border transition-colors ${
                    active
                      ? 'border-signal/40 text-signal bg-signal/10'
                      : 'border-transparent text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main key={location} className="flex-1 pt-14 page-enter">
        {children}
      </main>

      <footer className="border-t border-void-border">
        <div className="max-w-5xl mx-auto px-5 md:px-6 pt-8 pb-24 md:pb-8 flex justify-between font-mono text-[10px] text-zinc-500">
          <p>© {new Date().getFullYear()} FAHMI DINSEFA</p>
          <Link href="/" className="hover:text-signal transition-colors">FAHMIDINSEFA.COM</Link>
        </div>
      </footer>
    </div>
  );
};
