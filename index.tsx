import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// blog.fahmidinsefa.com and ama.fahmidinsefa.com used to host these pages;
// send old links to their home on the main domain (one domain is better for SEO).
const { hostname, pathname, search, hash } = window.location;
const legacy = hostname.startsWith('blog.') ? '/blog' : hostname.startsWith('ama.') ? '/ama' : null;
if (legacy) {
  const rest = pathname.replace(/^\/(blog|ama)(?=\/|$)/, '').replace(/\.html$/, '').replace(/^\/$/, '');
  window.location.replace(`https://fahmidinsefa.com${legacy}${rest}${search}${hash}`);
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);