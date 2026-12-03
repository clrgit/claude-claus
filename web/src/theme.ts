// The colour theme: follows the system, or is set to light or dark. Stored in localStorage
// and applied as <html data-theme="light|dark">, which picks the palette in styles.css.
import { useEffect, useState } from 'react';

export type ThemeSetting = 'system' | 'light' | 'dark';
const KEY = 'theme';
const media = window.matchMedia('(prefers-color-scheme: light)');

export const getTheme = (): ThemeSetting => (localStorage.getItem(KEY) as ThemeSetting) || 'system';

export function applyTheme(setting: ThemeSetting = getTheme()) {
  const light = setting === 'light' || (setting === 'system' && media.matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  // The title bar of the installed app (PWA) takes the page's background (--bg in styles.css).
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#e6e2da' : '#16171b');
}

// Follow the system while the setting is "system".
media.addEventListener('change', () => getTheme() === 'system' && applyTheme());

export function useTheme(): [ThemeSetting, (t: ThemeSetting) => void] {
  const [t, setT] = useState(getTheme);
  useEffect(() => applyTheme(t), [t]);
  return [
    t,
    (v) => {
      localStorage.setItem(KEY, v);
      setT(v);
    },
  ];
}
