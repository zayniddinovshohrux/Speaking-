import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { SessionProvider, applyAppearance } from './api.jsx';
import App from './App.jsx';
import '@fontsource-variable/inter';
import './styles.css';

applyAppearance(localStorage.getItem('sp-theme') || 'system');

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
      </SessionProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
