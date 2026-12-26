// Scriptable in-memory JobServiceApi for UI tests. Records every call in `calls`.
import { readFileSync, writeFileSync } from 'node:fs';
import type { ChatModel } from '../../src/agent/modelClient';
import type {
  ChatTurnOptions,
  CreateJobInput,
  JobEvent,
  JobServiceApi,
  JobSummary,
  SceneTypeIssue,
  StoryboardSyncResult,
  UriMapper
} from '../../src/app/jobServiceApi';
import type { Brief, JobStatus, Scene } from '../../src/core/schemas';
import type { ChatEntryView, JobView, SceneView, StepName } from '../../src/shared/protocol';
import { makeBrief, makeScenes } from './fixtures';

export interface FakeCall {
  method: string;
  args: unknown[];
}

export interface FakeJob {
  id: string;
  title: string;
  status: JobStatus;
  interrupted: boolean;
  brief: Brief;
  scenes: Scene[];
  step: StepName;
  chat: ChatEntryView[];
  storyboardVersion: number;
  /** Built versions per scene. Default: v1 for the first scene, none for the others. */
  sceneVersions?: Record<string, number[]>;
}

export class FakeJobService implements JobServiceApi {
  readonly calls: FakeCall[] = [];
  readonly jobs = new Map<string, FakeJob>();
  invalid: Array<{ id: string; error: string }> = [];
  interrupted: string[] = [];
  /** Where jobDir() points. Tests may set it to a temp dir. */
  root = '/fake/.director-cut/jobs';
  /** Reply streamed by chatSend. */
  chatReply = 'Hello from the fake crew.';
  /** Make the next call of this method reject. */
  failNext = new Map<string, Error>();
  disposed = false;
  /** What getTypeIssues returns, by `jobId/sceneId`. */
  typeIssues = new Map<string, SceneTypeIssue[]>();
  /** Versions picked through selectSceneVersion, by `jobId/sceneId`. */
  readonly selected = new Map<string, number>();
  private readonly listeners = new Set<(e: JobEvent) => void>();
  private nextId = 1;

  // ---- test helpers

  addJob(over: Partial<FakeJob> = {}): FakeJob {
    let id = over.id;
    while (!id || (over.id === undefined && this.jobs.has(id))) id = `job-${this.nextId++}`;
    const job: FakeJob = {
      id,
      title: 'Demo job',
      status: 'storyboard_review',
      interrupted: false,
      brief: makeBrief(),
      scenes: makeScenes(3),
      step: 'storyboard',
      chat: [],
      storyboardVersion: 1,
      ...over
    };
    this.jobs.set(id, job);
    return job;
  }

  emit(e: JobEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  callsOf(method: string): FakeCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  private rec(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
    const err = this.failNext.get(method);
    if (err) {
      this.failNext.delete(method);
      throw err;
    }
  }

  private job(id: string): FakeJob {
    const j = this.jobs.get(id);
    if (!j) throw new Error(`No such job: ${id}`);
    return j;
  }

  // ---- JobServiceApi

  onDidChange(listener: (e: JobEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listJobs(): Promise<{ jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> }> {
    this.rec('listJobs');
    const jobs = [...this.jobs.values()].map<JobSummary>((j) => ({
      id: j.id,
      title: j.title,
      status: j.status,
      interrupted: j.interrupted,
      updatedAt: '2026-01-01T00:00:00.000Z',
      scenes: j.scenes.map((s, i) => ({ id: s.id, title: s.title, status: i === 0 ? 'ready' : 'pending', version: i === 0 ? 1 : 0 })),
      storyboardVersion: j.storyboardVersion,
      hasOutput: j.status === 'done'
    }));
    return Promise.resolve({ jobs, invalid: this.invalid });
  }

  getJobView(id: string, uris: UriMapper): Promise<JobView> {
    this.rec('getJobView', id);
    const j = this.job(id);
    const scenes: SceneView[] = j.scenes.map((s, i) => {
      const versions = j.sceneVersions?.[s.id] ?? (i === 0 ? [1] : []);
      const version = versions.length ? Math.max(...versions) : 0;
      const view: SceneView = { id: s.id, title: s.title, kind: s.kind, seconds: s.seconds, narration: s.narration, status: version > 0 ? 'ready' : 'pending', version, versions };
      const picked = this.selected.get(`${id}/${s.id}`);
      const shown = picked !== undefined && versions.includes(picked) ? picked : version;
      if (shown !== version) view.selectedVersion = shown;
      if (shown > 0) view.previewUri = uris.toWebviewUri(`${this.root}/${id}/scenes/${s.id}/v${shown}/preview.mp4`);
      return view;
    });
    const view: JobView = {
      id: j.id,
      title: j.title,
      status: j.status,
      step: j.step,
      steps: { brief: 'reached', storyboard: 'current', scenes: 'locked', final: 'locked' },
      brief: j.brief,
      storyboard: {
        version: j.storyboardVersion,
        by: 'crew',
        at: '2026-01-01T00:00:00.000Z',
        summary: 'First draft',
        scenes,
        totalSeconds: scenes.reduce((a, s) => a + s.seconds, 0),
        estimate: { modelCalls: 3, maxModelCalls: 50, recordings: 1, voiceClips: 3 }
      },
      versions: [{ version: j.storyboardVersion, by: 'crew', at: '2026-01-01T00:00:00.000Z', summary: 'First draft' }],
      run: { live: false, paused: j.status === 'paused', interrupted: j.interrupted },
      output: [],
      canConfirm: j.status === 'storyboard_review',
      canStartBuilding: false,
      canMakeFinalCut: false,
      storyboardLocked: false,
      requestsPending: 0
    };
    return Promise.resolve(view);
  }

  getChat(id: string): Promise<ChatEntryView[]> {
    this.rec('getChat', id);
    return Promise.resolve([...this.job(id).chat]);
  }

  jobDir(id: string): string {
    return `${this.root}/${id}`;
  }

  sceneFile(id: string, sceneId: string, version?: number): string {
    return `${this.root}/${id}/scenes/${sceneId}/v${version ?? 1}/scene.html`;
  }

  getTypeIssues(id: string, sceneId: string): Promise<SceneTypeIssue[]> {
    this.rec('getTypeIssues', id, sceneId);
    return Promise.resolve([...(this.typeIssues.get(`${id}/${sceneId}`) ?? [])]);
  }

  createJob(input: CreateJobInput, opts?: { model?: ChatModel }): Promise<string> {
    this.rec('createJob', input, opts);
    const j = this.addJob({ title: input.title, brief: input.brief, status: 'draft', step: 'brief' });
    this.emit({ jobId: j.id, kind: 'created' });
    return Promise.resolve(j.id);
  }

  createDraft(input: CreateJobInput): Promise<string> {
    this.rec('createDraft', input);
    const j = this.addJob({ title: input.title, brief: input.brief, status: 'draft', step: 'brief', storyboardVersion: 0 });
    this.emit({ jobId: j.id, kind: 'created' });
    return Promise.resolve(j.id);
  }
  startUnderstanding(id: string, opts?: { model?: ChatModel }): Promise<void> {
    this.rec('startUnderstanding', id, opts?.model);
    this.set(id, { status: 'understanding' });
    return Promise.resolve();
  }

  private set(id: string, patch: Partial<FakeJob>, kind: JobEvent['kind'] = 'state'): void {
    Object.assign(this.job(id), patch);
    this.emit({ jobId: id, kind });
  }

  saveBrief(id: string, brief: Brief): Promise<void> {
    this.rec('saveBrief', id, brief);
    this.set(id, { brief });
    return Promise.resolve();
  }
  saveStoryboard(id: string, scenes: Scene[]): Promise<void> {
    this.rec('saveStoryboard', id, scenes);
    this.set(id, { scenes }, 'storyboard');
    return Promise.resolve();
  }
  /** Like the real service: a storyboard.json that differs from the job becomes the next version and the file is rewritten. */
  syncStoryboardFile(id: string): Promise<StoryboardSyncResult> {
    this.rec('syncStoryboardFile', id);
    const j = this.job(id);
    const file = `${this.root}/${id}/storyboard.json`;
    let raw: { version?: number; scenes?: Scene[] };
    try {
      raw = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; scenes?: Scene[] };
    } catch (err) {
      return Promise.resolve({ result: 'invalid', message: (err as Error).message });
    }
    if (!Array.isArray(raw.scenes)) return Promise.resolve({ result: 'invalid', message: 'scenes is missing' });
    const mirror = (): void => writeFileSync(file, JSON.stringify({ version: j.storyboardVersion, by: 'user', at: '2026-01-02T00:00:00.000Z', summary: 'sync', scenes: j.scenes }, null, 2) + '\n');
    if (JSON.stringify(raw.scenes) === JSON.stringify(j.scenes)) {
      if (raw.version === j.storyboardVersion) return Promise.resolve({ result: 'unchanged' });
      mirror();
      return Promise.resolve({ result: 'restored' });
    }
    j.scenes = raw.scenes;
    j.storyboardVersion += 1;
    mirror();
    this.emit({ jobId: id, kind: 'storyboard' });
    return Promise.resolve({ result: 'saved' });
  }
  askAi(id: string, text: string, sceneId?: string): Promise<void> {
    this.rec('askAi', id, text, sceneId);
    return Promise.resolve();
  }
  keepAiChange(id: string): Promise<void> {
    this.rec('keepAiChange', id);
    return Promise.resolve();
  }
  undoAiChange(id: string): Promise<void> {
    this.rec('undoAiChange', id);
    return Promise.resolve();
  }
  restoreStoryboard(id: string, version: number): Promise<void> {
    this.rec('restoreStoryboard', id, version);
    return Promise.resolve();
  }
  feedback(id: string, sceneId: string, text: string): Promise<void> {
    this.rec('feedback', id, sceneId, text);
    return Promise.resolve();
  }
  addRefs(id: string, sceneId: string | undefined, images: unknown[]): Promise<void> {
    this.rec('addRefs', id, sceneId, images.length);
    return Promise.resolve();
  }
  removeRef(id: string, sceneId: string | undefined, name: string): Promise<void> {
    this.rec('removeRef', id, sceneId, name);
    return Promise.resolve();
  }
  refsFromFolder(id: string): Promise<number> {
    this.rec('refsFromFolder', id);
    return Promise.resolve(0);
  }
  rebuild(id: string, sceneId: string): Promise<void> {
    this.rec('rebuild', id, sceneId);
    return Promise.resolve();
  }
  reviewScene(id: string, sceneId: string): Promise<void> {
    this.rec('reviewScene', id, sceneId);
    return Promise.resolve();
  }
  cancelReview(id: string, sceneId: string): Promise<void> {
    this.rec('cancelReview', id, sceneId);
    return Promise.resolve();
  }
  reviewApplied(id: string, sceneId: string, n: number): Promise<void> {
    this.rec('reviewApplied', id, sceneId, n);
    return Promise.resolve();
  }
  criticLog(id: string, sceneId: string, n: number): Promise<{ file: string; prompt: string }> {
    this.rec('criticLog', id, sceneId, n);
    return Promise.resolve({ file: `/jobs/${id}/scenes/${sceneId}/v1/critic-${n}.json`, prompt: 'ROLE: critic' });
  }
  stopCriticLoop(id: string): Promise<void> {
    this.rec('stopCriticLoop', id);
    return Promise.resolve();
  }
  deleteOldScenes(id: string): Promise<string[]> {
    this.rec('deleteOldScenes', id);
    return Promise.resolve([]);
  }
  setCriticModel(id: string, model: { id: string; vendor: string } | undefined): Promise<void> {
    this.rec('setCriticModel', id, model);
    return Promise.resolve();
  }
  editNarration(id: string, sceneId: string, text: string): Promise<void> {
    this.rec('editNarration', id, sceneId, text);
    return Promise.resolve();
  }
  runQueue(id: string): Promise<void> {
    this.rec('runQueue', id);
    return Promise.resolve();
  }

  stopAi(id: string): Promise<void> {
    this.rec('stopAi', id);
    return Promise.resolve();
  }

  buildAll(id: string): Promise<void> {
    this.rec('buildAll', id);
    return Promise.resolve();
  }

  previewVideo(id: string, sceneId: string): Promise<string> {
    this.rec('previewVideo', id, sceneId);
    return Promise.resolve(`${this.jobDir(id)}/scenes/${sceneId}/v1/preview.mp4`);
  }

  selectSceneVersion(id: string, sceneId: string, version: number): Promise<void> {
    this.rec('selectSceneVersion', id, sceneId, version);
    this.selected.set(`${id}/${sceneId}`, version);
    this.emit({ jobId: id, kind: 'scene' });
    return Promise.resolve();
  }
  setStep(id: string, step: StepName): Promise<void> {
    this.rec('setStep', id, step);
    this.set(id, { step });
    return Promise.resolve();
  }

  allowThirdParty(id: string, url: string): Promise<void> {
    this.rec('allowThirdParty', id, url);
    return Promise.resolve();
  }
  confirmStoryboard(id: string): Promise<void> {
    this.rec('confirmStoryboard', id);
    this.set(id, { status: 'building' });
    return Promise.resolve();
  }
  startBuilding(id: string): Promise<void> {
    this.rec('startBuilding', id);
    return Promise.resolve();
  }
  acceptScene(id: string, sceneId: string): Promise<void> {
    this.rec('acceptScene', id, sceneId);
    return Promise.resolve();
  }
  unacceptScene(id: string, sceneId: string): Promise<void> {
    this.rec('unacceptScene', id, sceneId);
    return Promise.resolve();
  }
  pause(id: string): Promise<void> {
    this.rec('pause', id);
    this.set(id, { status: 'paused' });
    return Promise.resolve();
  }
  resume(id: string): Promise<void> {
    this.rec('resume', id);
    this.set(id, { status: 'building', interrupted: false });
    return Promise.resolve();
  }
  cancel(id: string): Promise<void> {
    this.rec('cancel', id);
    this.set(id, { status: 'cancelled' });
    return Promise.resolve();
  }
  makeFinalCut(id: string): Promise<void> {
    this.rec('makeFinalCut', id);
    this.set(id, { status: 'rendering' });
    return Promise.resolve();
  }
  reopen(id: string): Promise<void> {
    this.rec('reopen', id);
    return Promise.resolve();
  }

  signIn(id: string): Promise<void> {
    this.rec('signIn', id);
    return Promise.resolve();
  }
  confirmSignedIn(id: string): Promise<void> {
    this.rec('confirmSignedIn', id);
    return Promise.resolve();
  }
  forgetSession(): Promise<void> {
    this.rec('forgetSession');
    return Promise.resolve();
  }

  async chatSend(id: string, text: string, opts?: ChatTurnOptions): Promise<void> {
    this.rec('chatSend', id, text, opts?.model);
    const j = this.job(id);
    j.chat.push({ id: `u${j.chat.length}`, at: '2026-01-01T00:00:00.000Z', kind: 'user', text });
    for (const word of this.chatReply.split(' ')) opts?.onDelta?.(`${word} `);
    j.chat.push({ id: `a${j.chat.length}`, at: '2026-01-01T00:00:01.000Z', kind: 'assistant', text: this.chatReply });
    this.emit({ jobId: id, kind: 'chat' });
    await Promise.resolve();
  }
  chatStop(id: string): void {
    this.rec('chatStop', id);
  }

  findInterrupted(): Promise<string[]> {
    this.rec('findInterrupted');
    return Promise.resolve([...this.interrupted]);
  }
  copyOutput(id: string): Promise<string | undefined> {
    this.rec('copyOutput', id);
    return Promise.resolve(undefined);
  }
  async deleteJob(id: string, opts?: { trash?: (dir: string) => Promise<void> }): Promise<void> {
    this.rec('deleteJob', id);
    this.job(id);
    if (opts?.trash) await opts.trash(this.jobDir(id));
    this.jobs.delete(id);
    this.emit({ jobId: id, kind: 'removed' });
  }
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
