import React from 'react';
import { SectionType } from '../types';
import { Link, useLocation } from 'wouter';
import { ArrowUpRight } from 'lucide-react';

interface NavigationProps {
  activeSection: string;
  onSelect: (section: string) => void;
}

const navItems: { id: string; label: string; href?: string }[] = [
  { id: SectionType.INTRO, label: 'Home' },
  { id: SectionType.EXPERIENCE, label: 'Experience' },
  { id: SectionType.PROJECTS, label: 'Projects' },
  { id: SectionType.EDUCATION, label: 'Education' },
  { id: SectionType.ALGORITHMS, label: 'CP' },
  { id: SectionType.SYSTEMS, label: 'Skills' },
  { id: SectionType.ACHIEVEMENTS, label: 'Honors' },
  { id: SectionType.MENTORSHIP, label: 'Mentorship' },
  { id: SectionType.CONTACT, label: 'Contact' },
  // Their own pages, not sections of this one
  { id: 'blog', label: 'Blog', href: '/blog' },
  { id: 'ama', label: 'AMA', href: '/ama' },
];

// Sections scroll within the home page (a button); Blog/AMA are pages (a real link)
const NavEntry: React.FC<{ href?: string; onClick: () => void; className: string; children: React.ReactNode }> = ({
  href,
  onClick,
  className,
  children,
}) =>
  href ? (
    <Link href={href} className={className}>{children}</Link>
  ) : (
    <button onClick={onClick} className={className}>{children}</button>
  );

export const Navigation: React.FC<NavigationProps> = ({ activeSection, onSelect }) => {
  const [location, setLocation] = useLocation();

  const handleSelect = (item: typeof navItems[0]) => {
    if (location !== '/') {
      setLocation('/');
      // Need a slight delay to allow rendering the home page before scrolling
      setTimeout(() => onSelect(item.id), 100);
    } else {
      onSelect(item.id);
    }
  };

  return (
    <nav className="flex flex-col space-y-1 relative">
      {/* Background Line */}
      <div className="absolute left-[5px] top-4 bottom-4 w-px bg-void-border z-0"></div>

      {navItems.map((item) => {
        const isActive = !item.href && location === '/' && activeSection === item.id;
        const className = 'group relative flex items-center space-x-4 py-2.5 md:py-2 z-10 w-full text-left focus:outline-none';
        return (
          <NavEntry key={item.id} href={item.href} onClick={() => handleSelect(item)} className={className}>
            <div className={`
              w-[11px] h-[11px] rounded-full border-2 transition-all duration-300 flex items-center justify-center bg-void
              ${isActive ? 'border-signal scale-110' : 'border-void-border group-hover:border-zinc-500'}
            `}>
              {isActive && <div className="w-[3px] h-[3px] bg-signal rounded-full"></div>}
            </div>
            
            <span className={`
              font-mono text-sm transition-colors duration-300
              ${isActive ? 'text-signal' : 'text-zinc-500 group-hover:text-zinc-300'}
            `}>
              {item.label}
            </span>
            {item.href && (
              <ArrowUpRight size={12} className="text-zinc-600 group-hover:text-signal transition-colors" />
            )}
          </NavEntry>
        );
      })}
    </nav>
  );
};