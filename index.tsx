import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Old blog./ama. subdomain links are redirected by the inline script in index.html.
const isLegacyHost = /^(blog|ama)\./.test(window.location.hostname);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
if (!isLegacyHost) root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);