// Status bar: the most relevant job and its state, plus the current model (R16.8). Updated by events only.
import * as vscode from 'vscode';
import type { JobServiceApi, JobSummary } from '../app/jobServiceApi';
import { STATUS_TEXT } from './jobsTreeModel';
import type { ModelState } from './modelState';
import { jobStatusText, statusBarText } from './statusBarText';
import { affectsJobList, Debounced, REFRESH_DEBOUNCE_MS } from './refreshModel';

const ACTIVE = ['understanding', 'building', 'rendering', 'paused', 'awaiting_confirmation'];

/** The job to show: a running one first, then a paused or waiting one, then the newest. */
export function pickStatusJob(jobs: readonly JobSummary[]): JobSummary | undefined {
  const live = jobs.filter((j) => ACTIVE.includes(j.status) || j.interrupted);
  const pool = live.length ? live : jobs.filter((j) => !['done', 'cancelled'].includes(j.status));
  return [...pool].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export class StatusBar implements vscode.Disposable {
  private readonly job = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private readonly model = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  private readonly subs: vscode.Disposable[] = [];
  private readonly off: () => void;
  private readonly later = new Debounced(() => void this.update(), REFRESH_DEBOUNCE_MS);

  constructor(
    private readonly api: JobServiceApi,
    private readonly modelState: ModelState
  ) {
    this.model.command = 'directorsCut.pickModel';
    this.model.name = "Director's Cut model";
    this.job.name = "Director's Cut job";
    this.off = api.onDidChange((e) => {
      if (affectsJobList(e.kind)) this.later.call();
    });
    this.subs.push(modelState.onDidChange(() => this.updateModel()), this.job, this.model);
    this.updateModel();
    void this.update();
  }

  private updateModel(): void {
    const st = this.modelState.status();
    const m = this.modelState.current;
    // Icons only: the words live in the tooltip, so the status bar stays short.
    const t = statusBarText({ source: st.source, ...(m ? { model: m.name, vendor: m.vendor } : {}), ...(st.label ? { label: st.label } : {}) });
    this.model.text = t.text;
    this.model.tooltip = t.tooltip;
    this.model.accessibilityInformation = { label: t.tooltip };
    this.model.show();
  }

  async update(): Promise<void> {
    let jobs: JobSummary[] = [];
    try {
      jobs = (await this.api.listJobs()).jobs;
    } catch {
      jobs = [];
    }
    const j = pickStatusJob(jobs);
    if (!j) {
      this.job.hide();
      return;
    }
    const running = ['understanding', 'building', 'rendering'].includes(j.status) && !j.interrupted;
    const status = j.interrupted ? 'Interrupted' : STATUS_TEXT[j.status];
    this.job.text = jobStatusText(running, j.interrupted);
    this.job.tooltip = `Director's Cut: ${j.title}: ${status}. Click to open.`;
    this.job.command = { command: 'directorsCut.openJob', title: 'Open job', arguments: [j.id] };
    this.job.accessibilityInformation = { label: `Director's Cut: ${j.title}, ${status}` };
    this.job.show();
  }

  dispose(): void {
    this.off();
    this.later.dispose();
    for (const s of this.subs) s.dispose();
  }
}
