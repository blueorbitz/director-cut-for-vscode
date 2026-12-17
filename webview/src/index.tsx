// Entry point. esbuild bundles this to dist/webview/index.js and index.css.
// The host page injects acquireVsCodeApi() before this script runs.
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-badge/index.js';
import '@vscode/codicons/dist/codicon.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import type { VsApi } from './model';

declare function acquireVsCodeApi(): VsApi;

const mount = document.getElementById('root');
if (!mount) throw new Error('The page has no #root element.');
createRoot(mount).render(<App api={acquireVsCodeApi()} />);
