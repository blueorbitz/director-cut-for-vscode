// Status bar: the most relevant job and its state, plus the current model (R16.8). Updated by events only.
import * as vscode from 'vscode';
import type { JobServiceApi, JobSummary } from '../app/jobServiceApi';
import { STATUS_TEXT } from './jobsTreeModel';
import type { ModelState } from './modelState';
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
    if (st.source === 'picked' && m) {
      this.model.text = `$(sparkle) ${m.name}`;
      this.model.tooltip = `Director's Cut uses ${m.name} (${m.vendor}). Click to change. A change applies to the next step.`;
    } else if (st.source === 'default') {
      this.model.text = `$(sparkle) ${st.label} (default)`;
      this.model.tooltip = `No model picked: Director's Cut uses the default model ${st.label}. Click to pick another.`;
    } else {
      this.model.text = '$(sparkle) Pick model';
      this.model.tooltip = "Pick the language model Director's Cut uses, or set directorsCut.model.default.";
    }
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
    this.job.text = `$(${running ? 'sync~spin' : j.interrupted ? 'warning' : 'device-camera-video'}) ${j.title}: ${status}`;
    this.job.tooltip = `Open "${j.title}"`;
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
