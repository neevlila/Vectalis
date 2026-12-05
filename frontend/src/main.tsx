import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

// Apply saved or OS-preferred theme synchronously before initial mount to prevent flash
const savedTheme = localStorage.getItem('nexus_bi_theme');
const preferredLight =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-color-scheme: light)').matches;
const initialTheme =
  savedTheme === 'light' || savedTheme === 'dark'
    ? savedTheme
    : preferredLight
      ? 'light'
      : 'dark';
document.documentElement.classList.toggle('dark', initialTheme === 'dark');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
