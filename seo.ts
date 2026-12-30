import { useEffect } from 'react';

// Keeps <title>, description, canonical, Open Graph and Twitter tags in step
// with the current page. scripts/prerender.ts writes the same tags into
// static HTML at build time, for crawlers and link previews that don't run JS.

export const SITE_URL = 'https://fahmidinsefa.com';
export const SITE_NAME = 'Fahmi Dinsefa Jemal';
const DEFAULT_IMAGE = `${SITE_URL}/mainpicfahmi.jpg`;

export interface SeoOptions {
  title: string;
  description: string;
  path: string;
  type?: 'website' | 'article';
  jsonLd?: object;
}

const setMeta = (attr: 'name' | 'property', key: string, value: string) => {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
};

export const useSeo = ({ title, description, path, type = 'website', jsonLd }: SeoOptions) => {
  useEffect(() => {
    const url = `${SITE_URL}${path}`;
    document.title = title;
    setMeta('name', 'description', description);
    setMeta('property', 'og:title', title);
    setMeta('property', 'og:description', description);
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:type', type);
    setMeta('property', 'og:image', DEFAULT_IMAGE);
    setMeta('name', 'twitter:title', title);
    setMeta('name', 'twitter:description', description);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = url;

    const id = 'page-jsonld';
    document.getElementById(id)?.remove();
    if (jsonLd) {
      const script = document.createElement('script');
      script.id = id;
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(jsonLd);
      document.head.appendChild(script);
    }
  }, [title, description, path, type, jsonLd]);
};
