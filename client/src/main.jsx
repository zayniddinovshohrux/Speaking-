import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { SessionProvider, applyAppearance } from './api.jsx';
import App from './App.jsx';
import '@fontsource-variable/inter';
import './styles.css';

applyAppearance(localStorage.getItem('sp-theme') || 'system');

// Production-only service worker (see public/sw.js). Never registered in
// dev, where it would fight Vite HMR. Failure to register (unsupported
// browser, non-secure context) must never break the app.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
