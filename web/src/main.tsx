import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { applyTheme } from './theme';

applyTheme(); // before the first render, so the page doesn't flash in the other theme

createRoot(document.getElementById('root')!).render(<App />);
