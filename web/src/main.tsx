import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { applyTheme } from './theme';

applyTheme(); // before the first render, so the page doesn't flash in the other theme

createRoot(document.getElementById('root')!).render(<App />);

// Installable as an app (PWA). Not in dev, where a service worker would get in the way of Vite's reloads.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
