// HTML shells for webviews. Pure functions, no `vscode` import, so the CSP and escaping are unit tested (T10.1).
import { randomBytes } from 'node:crypto';
import type { SetupReport } from '../core/ports';

export type WebviewMode = 'panel' | 'storyboard';

export function makeNonce(): string {
  return randomBytes(16).toString('base64url');
}

export function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function csp(cspSource: string, nonce: string): string {
  return [
    "default-src 'none'",
    `img-src ${cspSource} data:`,
    `media-src ${cspSource}`,
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${cspSource}`
  ].join('; ');
}

export interface AppHtmlOptions {
  cspSource: string;
  nonce: string;
  mode: WebviewMode;
  jobId: string;
  title: string;
  /** Webview URIs of dist/webview/index.js and index.css. Undefined while the webview app is not built. */
  scriptUri?: string;
  styleUri?: string;
  /** Integration tests only (DC_TEST=1): lets the app answer the test-only 'dc:dump' message. */
  test?: boolean;
}

// Shown until the webview app exists. Prints every message the host sends, so the host can be tested alone.
const PLACEHOLDER_SCRIPT = `
const vscode = acquireVsCodeApi();
const out = document.getElementById('out');
vscode.setState({ jobId: document.body.dataset.jobId });
const last = {};
window.addEventListener('message', (e) => {
  if (!e.data || typeof e.data.t !== 'string') return;
  last[e.data.t] = e.data;
  out.textContent = JSON.stringify(last, null, 2);
});
vscode.postMessage({ t: 'ready' });
`;

const PLACEHOLDER_STYLE = `
body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 12px; }
pre { white-space: pre-wrap; word-break: break-word; font-family: var(--vscode-editor-font-family); }
`;

export function appHtml(o: AppHtmlOptions): string {
  const attrs = `data-mode="${esc(o.mode)}" data-job-id="${esc(o.jobId)}"${o.test ? ' data-test="1"' : ''}`;
  const head = `<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp(o.cspSource, o.nonce)}"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(o.title)}</title>`;
  if (o.scriptUri) {
    const style = o.styleUri ? `<link rel="stylesheet" href="${esc(o.styleUri)}">` : '';
    return `<!DOCTYPE html><html lang="en"><head>${head}${style}</head><body ${attrs}><div id="root"></div><script type="module" nonce="${o.nonce}" src="${esc(o.scriptUri)}"></script></body></html>`;
  }
  return `<!DOCTYPE html><html lang="en"><head>${head}<style nonce="${o.nonce}">${PLACEHOLDER_STYLE}</style></head><body ${attrs}><h2>${esc(o.title)}</h2><p>The Director's Cut webview is not built yet. State from the extension:</p><pre id="out" aria-live="polite"></pre><script nonce="${o.nonce}">${PLACEHOLDER_SCRIPT}</script></body></html>`;
}

const SETUP_STYLE = `
body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px; max-width: 760px; }
h1 { font-size: 1.4em; }
.item { display: flex; gap: 12px; align-items: flex-start; padding: 8px 0; border-bottom: 1px solid var(--vscode-widget-border, transparent); }
.state { min-width: 56px; font-weight: 600; }
.pass { color: var(--vscode-testing-iconPassed); }
.warn { color: var(--vscode-editorWarning-foreground); }
.fail { color: var(--vscode-errorForeground); }
.detail { opacity: 0.85; }
code { font-family: var(--vscode-editor-font-family); }
button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: 0; padding: 4px 10px; margin: 4px 6px 0 0; cursor: pointer; }
button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
`;

const SETUP_SCRIPT = `
const vscode = acquireVsCodeApi();
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.fix) vscode.postMessage({ t: 'fix', action: b.dataset.fix });
  else if (b.dataset.copy) vscode.postMessage({ t: 'copy', text: b.dataset.copy });
  else if (b.dataset.recheck) vscode.postMessage({ t: 'recheck' });
});
`;

const FIX_LABEL: Record<string, string> = {
  installRuntime: 'Install runtime',
  installPlaywright: 'Install browser',
  installPiper: 'Install voice',
  pickModel: 'Pick model',
  trustWorkspace: 'Trust workspace'
};

export const SETUP_FIX_ACTIONS = Object.keys(FIX_LABEL);

export function setupHtml(report: SetupReport | undefined, error: string | undefined, cspSource: string, nonce: string): string {
  const items = (report?.items ?? [])
    .map((i) => {
      const fix = i.fixAction && i.state !== 'pass' ? `<button data-fix="${esc(i.fixAction)}">${esc(FIX_LABEL[i.fixAction] ?? i.fixAction)}</button>` : '';
      const copy = i.fixCommand && i.state !== 'pass' ? `<button class="secondary" data-copy="${esc(i.fixCommand)}">Copy command</button>` : '';
      const cmd = i.fixCommand && i.state !== 'pass' ? `<div><code>${esc(i.fixCommand)}</code></div>` : '';
      return `<div class="item"><span class="state ${i.state}">${i.state.toUpperCase()}</span><div><strong>${esc(i.label)}</strong>${i.required ? '' : ' (optional)'}<div class="detail">${esc(i.detail)}</div>${cmd}${fix}${copy}</div></div>`;
    })
    .join('');
  const summary = error
    ? `<p class="fail">Could not check the setup: ${esc(error)}</p>`
    : report
      ? `<p>${report.ready ? 'Everything required is ready.' : 'Something required is missing.'}</p>`
      : '<p>Checking...</p>';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp(cspSource, nonce)}"><title>Director's Cut setup</title><style nonce="${nonce}">${SETUP_STYLE}</style></head><body><h1>Director's Cut setup</h1>${summary}${items}<button class="secondary" data-recheck="1">Check again</button><script nonce="${nonce}">${SETUP_SCRIPT}</script></body></html>`;
}
