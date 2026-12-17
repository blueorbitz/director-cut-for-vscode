// Test-only: when the host (in an integration test run) posts {t:'dc:dump', id}, answer with the page text,
// the HTML and the uncaught errors seen so far, so the test can read the real DOM of the webview.
// Installed only when <body data-test="1">, which the host sets only when DC_TEST=1. Not part of the protocol.
import type { VsApi } from './model';

export function installTestDump(api: VsApi, win: Window, doc: Document): void {
  const errors: string[] = [];
  win.addEventListener('error', (e: ErrorEvent) => errors.push(String((e.error as Error | undefined)?.stack ?? e.message)));
  win.addEventListener('message', (e: MessageEvent) => {
    const m = e.data as { t?: unknown; id?: unknown } | null;
    if (!m || m.t !== 'dc:dump' || typeof m.id !== 'string') return;
    const root = doc.getElementById('root');
    const reply = { t: 'dc:dump', id: m.id, text: (root?.innerText || root?.textContent || '').trim(), html: root?.innerHTML ?? '', errors: errors.slice(-5) };
    (api as unknown as { postMessage(x: unknown): void }).postMessage(reply);
  });
}
