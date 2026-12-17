// Entry point. esbuild bundles this to dist/webview/index.js and index.css.
// The host page injects acquireVsCodeApi() before this script runs, and puts the job id and the mode
// on <body> (data-job-id, data-mode: 'panel' or 'storyboard'). data-test="1" only in integration tests.
import '@vscode-elements/elements/dist/vscode-button/index.js';
import '@vscode-elements/elements/dist/vscode-badge/index.js';
import '@vscode/codicons/dist/codicon.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { readHostPage } from './model';
import type { VsApi } from './model';
import { installTestDump } from './testDump';

declare function acquireVsCodeApi(): VsApi;

const mount = document.getElementById('root');
if (!mount) throw new Error('The page has no #root element.');
const api = acquireVsCodeApi();
const page = readHostPage(document.body.dataset);
if (page.test) installTestDump(api, window, document);
createRoot(mount).render(<App api={api} mode={page.mode} {...(page.jobId ? { jobId: page.jobId } : {})} />);
