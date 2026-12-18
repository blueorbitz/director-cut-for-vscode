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
  /** Webview URIs of dist/webview/index.js and index.css. Undefined when the file is missing (a fallback page is shown). */
  scriptUri?: string;
  styleUri?: string;
  /** Integration tests only (DC_TEST=1): lets the app answer the test-only 'dc:dump' message. */
  test?: boolean;
}

const MISSING_STYLE = '.missing { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 12px; }';

export function appHtml(o: AppHtmlOptions): string {
  const attrs = `data-mode="${esc(o.mode)}" data-job-id="${esc(o.jobId)}"${o.test ? ' data-test="1"' : ''}`;
  const head = `<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp(o.cspSource, o.nonce)}"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(o.title)}</title>`;
  if (o.scriptUri) {
    const style = o.styleUri ? `<link rel="stylesheet" href="${esc(o.styleUri)}">` : '';
    return `<!DOCTYPE html><html lang="en"><head>${head}${style}</head><body ${attrs}><div id="root"></div><script type="module" nonce="${o.nonce}" src="${esc(o.scriptUri)}"></script></body></html>`;
  }
  // The packaged extension always ships dist/webview/index.js. Without it (a broken install or a dev build that
  // skipped the webview) say so plainly. No script runs on this page.
  return `<!DOCTYPE html><html lang="en"><head>${head}<style nonce="${o.nonce}">${MISSING_STYLE}</style></head><body ${attrs}><div class="missing" role="alert"><h2>${esc(o.title)}</h2><p>The Director's Cut view is missing from this install (dist/webview/index.js). Reinstall the extension, or run <code>npm run build</code> in a development checkout, then reopen the job.</p></div></body></html>`;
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

export interface PreviewHtmlOptions {
  cspSource: string;
  nonce: string;
  title: string;
  videoUri: string;
  captionsUri?: string;
}

/**
 * The large preview page: the video fills the editor tab. "Actual size" shows one video pixel per screen pixel,
 * which is how to judge sharpness. Theme colors only.
 */
export function previewHtml(o: PreviewHtmlOptions): string {
  const track = o.captionsUri ? `<track kind="captions" srclang="en" label="Captions" src="${esc(o.captionsUri)}" default>` : '';
  const csp = ["default-src 'none'", `media-src ${o.cspSource}`, `img-src ${o.cspSource} data:`, `style-src 'nonce-${o.nonce}'`, `script-src 'nonce-${o.nonce}'`].join('; ');
  const style = `
html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; background: var(--vscode-editor-background); color: var(--vscode-foreground); font-family: var(--vscode-font-family); }
.bar { display: flex; gap: 8px; align-items: center; padding: 6px 12px; border-bottom: 1px solid var(--vscode-panel-border); }
.bar h1 { font-size: 1em; margin: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid var(--vscode-contrastBorder, transparent); padding: 3px 10px; cursor: pointer; font: inherit; }
.bar button:hover { background: var(--vscode-button-secondaryHoverBackground); }
.bar button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.stage { flex: 1; min-height: 0; overflow: auto; display: flex; align-items: center; justify-content: center; }
.stage.fit video { width: 100%; height: 100%; object-fit: contain; }
.stage.actual { display: block; }
.stage.actual video { width: auto; height: auto; max-width: none; display: block; margin: 0 auto; }
.info { font-size: 0.9em; opacity: 0.8; }
`;
  const script = `
const api = acquireVsCodeApi();
const v = document.getElementById('v'), stage = document.getElementById('stage'), mode = document.getElementById('mode'), info = document.getElementById('info');
function setMode(actual) {
  stage.className = 'stage ' + (actual ? 'actual' : 'fit');
  mode.textContent = actual ? 'Fit to window' : 'Actual size (1:1)';
  mode.setAttribute('aria-pressed', String(actual));
}
mode.addEventListener('click', () => setMode(stage.classList.contains('fit')));
document.getElementById('fs').addEventListener('click', () => api.postMessage({ t: 'toggleFullScreen' }));
v.addEventListener('loadedmetadata', () => { info.textContent = v.videoWidth + ' x ' + v.videoHeight + ' pixels, ' + Math.round(v.duration) + ' s'; });
document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') mode.click(); if (e.key === ' ') { e.preventDefault(); v.paused ? v.play() : v.pause(); } });
setMode(false);
`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(o.title)}</title><style nonce="${o.nonce}">${style}</style></head><body><div class="bar"><h1>${esc(o.title)}</h1><span class="info" id="info" role="status"></span><button type="button" id="mode" aria-pressed="false">Actual size (1:1)</button><button type="button" id="fs" title="Window full screen (F11)">Full screen</button></div><div class="stage fit" id="stage"><video id="v" controls controlsList="nofullscreen" autoplay src="${esc(o.videoUri)}" aria-label="${esc(o.title)}">${track}</video></div><script nonce="${o.nonce}">${script}</script></body></html>`;
}
