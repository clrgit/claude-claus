// What is on screen, kept in the URL hash (#s=<session>&t=<tab>&g=<git panel>), so a refresh
// comes back to the same session and tabs, each browser tab keeps its own view, and a view can
// be bookmarked. The last tab of every session is also remembered for this browser tab, so
// switching sessions brings back where you were in each.

type Key = 's' | 't' | 'g';

export function getView(key: Key): string | null {
  return new URLSearchParams(location.hash.slice(1)).get(key);
}

export function setView(values: Partial<Record<Key, string | null>>) {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const [k, v] of Object.entries(values)) v ? p.set(k, v) : p.delete(k);
  const hash = p.toString();
  if (hash !== location.hash.slice(1)) history.replaceState(null, '', `${location.pathname}${location.search}${hash ? '#' + hash : ''}`);
}

const tabKey = (session: string) => `tab:${session}`;
export const rememberTab = (session: string, tab: string) => sessionStorage.setItem(tabKey(session), tab);
export const rememberedTab = (session: string) => sessionStorage.getItem(tabKey(session));
export const rememberGitPanel = (session: string, panel: string) => sessionStorage.setItem(`git:${session}`, panel);
export const rememberedGitPanel = (session: string) => sessionStorage.getItem(`git:${session}`);
