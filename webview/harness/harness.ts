// Test harness: gives the webview a fake acquireVsCodeApi, applies a VS Code theme and lets a test
// push host messages and read what the view posted. Loaded BEFORE dist/webview/index.js.
import type { HostToView, ViewToHost } from '../../src/shared/protocol';
import { applyTheme } from './themes';
import type { ThemeName } from './themes';

export interface HarnessApi {
  push(message: HostToView): void;
  posted(): ViewToHost[];
  clearPosted(): void;
  setTheme(name: ThemeName): void;
  state(): unknown;
}

declare global {
  interface Window {
    acquireVsCodeApi: () => { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };
    __harness: HarnessApi;
  }
}

const posted: ViewToHost[] = [];
const KEY = 'harness-webview-state';

window.acquireVsCodeApi = () => ({
  postMessage(m: unknown) {
    posted.push(JSON.parse(JSON.stringify(m)) as ViewToHost);
  },
  getState() {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  },
  setState(s: unknown) {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  }
});

const params = new URLSearchParams(location.search);
const theme = (params.get('theme') ?? 'dark') as ThemeName;
if (params.get('fresh') === '1') sessionStorage.removeItem(KEY);
applyTheme(theme);

window.__harness = {
  push(message) {
    window.postMessage(message, '*');
  },
  posted: () => posted.slice(),
  clearPosted() {
    posted.length = 0;
  },
  setTheme: (n) => applyTheme(n),
  state: () => window.acquireVsCodeApi().getState()
};
