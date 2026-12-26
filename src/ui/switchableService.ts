// A JobServiceApi that forwards to a replaceable target. The UI holds this one object for its whole life, so the
// service can be rebuilt (config change), replaced in tests, or be an "unavailable" stand-in when start-up failed.
import type { JobEvent, JobServiceApi, JobSummary } from '../app/jobServiceApi';

export class SwitchableService implements JobServiceApi {
  private target: JobServiceApi;
  private unsubscribe: () => void;
  private readonly listeners = new Set<(e: JobEvent) => void>();

  constructor(initial: JobServiceApi) {
    this.target = initial;
    this.unsubscribe = initial.onDidChange((e) => this.fire(e));
  }

  private fire(e: JobEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  /** Swaps the target and tells listeners to refresh. The caller disposes the old target. */
  set(next: JobServiceApi): void {
    this.unsubscribe();
    this.target = next;
    this.unsubscribe = next.onDidChange((e) => this.fire(e));
    this.fire({ jobId: '', kind: 'created' });
  }

  get current(): JobServiceApi {
    return this.target;
  }

  onDidChange(listener: (e: JobEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listJobs = (): ReturnType<JobServiceApi['listJobs']> => this.target.listJobs();
  getJobView: JobServiceApi['getJobView'] = (id, uris) => this.target.getJobView(id, uris);
  getChat: JobServiceApi['getChat'] = (id) => this.target.getChat(id);
  jobDir: JobServiceApi['jobDir'] = (id) => this.target.jobDir(id);
  sceneFile: JobServiceApi['sceneFile'] = (id, s, v) => this.target.sceneFile(id, s, v);
  getTypeIssues: JobServiceApi['getTypeIssues'] = (id, s) => this.target.getTypeIssues(id, s);
  createJob: JobServiceApi['createJob'] = (i, o) => this.target.createJob(i, o);
  createDraft: JobServiceApi['createDraft'] = (i) => this.target.createDraft(i);
  startUnderstanding: JobServiceApi['startUnderstanding'] = (id, o) => this.target.startUnderstanding(id, o);
  saveBrief: JobServiceApi['saveBrief'] = (id, b) => this.target.saveBrief(id, b);
  saveStoryboard: JobServiceApi['saveStoryboard'] = (id, s) => this.target.saveStoryboard(id, s);
  askAi: JobServiceApi['askAi'] = (id, t, s) => this.target.askAi(id, t, s);
  keepAiChange: JobServiceApi['keepAiChange'] = (id) => this.target.keepAiChange(id);
  undoAiChange: JobServiceApi['undoAiChange'] = (id) => this.target.undoAiChange(id);
  restoreStoryboard: JobServiceApi['restoreStoryboard'] = (id, v) => this.target.restoreStoryboard(id, v);
  feedback: JobServiceApi['feedback'] = (id, s, t, i) => (i ? this.target.feedback(id, s, t, i) : this.target.feedback(id, s, t));
  addRefs: JobServiceApi['addRefs'] = (id, s, i) => this.target.addRefs(id, s, i);
  removeRef: JobServiceApi['removeRef'] = (id, s, n) => this.target.removeRef(id, s, n);
  refsFromFolder: JobServiceApi['refsFromFolder'] = (id) => this.target.refsFromFolder(id);
  rebuild: JobServiceApi['rebuild'] = (id, s) => this.target.rebuild(id, s);
  editNarration: JobServiceApi['editNarration'] = (id, s, t) => this.target.editNarration(id, s, t);
  reviewScene: JobServiceApi['reviewScene'] = (id, s) => this.target.reviewScene(id, s);
  cancelReview: JobServiceApi['cancelReview'] = (id, s) => this.target.cancelReview(id, s);
  reviewApplied: JobServiceApi['reviewApplied'] = (id, s, n) => this.target.reviewApplied(id, s, n);
  criticLog: JobServiceApi['criticLog'] = (id, s, n) => this.target.criticLog(id, s, n);
  setCriticModel: JobServiceApi['setCriticModel'] = (id, m) => this.target.setCriticModel(id, m);
  stopCriticLoop: JobServiceApi['stopCriticLoop'] = (id) => this.target.stopCriticLoop(id);
  deleteOldScenes: JobServiceApi['deleteOldScenes'] = (id) => this.target.deleteOldScenes(id);
  setStep: JobServiceApi['setStep'] = (id, s) => this.target.setStep(id, s);
  selectSceneVersion: JobServiceApi['selectSceneVersion'] = (id, s, v) => this.target.selectSceneVersion(id, s, v);
  buildAll: JobServiceApi['buildAll'] = (id) => this.target.buildAll(id);
  runQueue: JobServiceApi['runQueue'] = (id) => this.target.runQueue(id);
  stopAi: JobServiceApi['stopAi'] = (id) => this.target.stopAi(id);
  previewVideo: JobServiceApi['previewVideo'] = (id, s, cb) => this.target.previewVideo(id, s, cb);
  allowThirdParty: JobServiceApi['allowThirdParty'] = (id, u) => this.target.allowThirdParty(id, u);
  confirmStoryboard: JobServiceApi['confirmStoryboard'] = (id) => this.target.confirmStoryboard(id);
  startBuilding: JobServiceApi['startBuilding'] = (id) => this.target.startBuilding(id);
  acceptScene: JobServiceApi['acceptScene'] = (id, s) => this.target.acceptScene(id, s);
  unacceptScene: JobServiceApi['unacceptScene'] = (id, s) => this.target.unacceptScene(id, s);
  pause: JobServiceApi['pause'] = (id) => this.target.pause(id);
  resume: JobServiceApi['resume'] = (id) => this.target.resume(id);
  cancel: JobServiceApi['cancel'] = (id) => this.target.cancel(id);
  makeFinalCut: JobServiceApi['makeFinalCut'] = (id) => this.target.makeFinalCut(id);
  reopen: JobServiceApi['reopen'] = (id) => this.target.reopen(id);
  signIn: JobServiceApi['signIn'] = (id) => this.target.signIn(id);
  confirmSignedIn: JobServiceApi['confirmSignedIn'] = (id) => this.target.confirmSignedIn(id);
  forgetSession: JobServiceApi['forgetSession'] = () => this.target.forgetSession();
  chatSend: JobServiceApi['chatSend'] = (id, t, o) => this.target.chatSend(id, t, o);
  chatStop: JobServiceApi['chatStop'] = (id) => this.target.chatStop(id);
  findInterrupted: JobServiceApi['findInterrupted'] = () => this.target.findInterrupted();
  copyOutput: JobServiceApi['copyOutput'] = (id) => this.target.copyOutput(id);
  deleteJob: JobServiceApi['deleteJob'] = (id, o) => this.target.deleteJob(id, o);
  syncStoryboardFile: NonNullable<JobServiceApi['syncStoryboardFile']> = (id) => this.target.syncStoryboardFile?.(id) ?? Promise.resolve({ result: 'ignored' });
  isBusy = (): boolean => this.target.isBusy?.() ?? false;
  applyConfig: NonNullable<JobServiceApi['applyConfig']> = (next) => this.target.applyConfig?.(next);

  /** Stops forwarding. Disposing the target is the owner's job (the stack). */
  dispose(): void {
    this.unsubscribe();
    this.listeners.clear();
  }
}

/** Stand-in used when the real service could not start. Reads are empty, every action explains why. */
export function unavailableService(reason: string): JobServiceApi {
  const fail = (): never => {
    throw new Error(`Director's Cut could not start: ${reason}`);
  };
  const failAsync = (): Promise<never> => Promise.reject(new Error(`Director's Cut could not start: ${reason}`));
  return {
    onDidChange: () => () => undefined,
    listJobs: (): Promise<{ jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> }> => Promise.resolve({ jobs: [], invalid: [] }),
    getJobView: failAsync,
    getChat: () => Promise.resolve([]),
    jobDir: fail,
    sceneFile: fail,
    getTypeIssues: () => Promise.resolve([]),
    createJob: failAsync,
    createDraft: failAsync,
    startUnderstanding: failAsync,
    saveBrief: failAsync,
    saveStoryboard: failAsync,
    askAi: failAsync,
    keepAiChange: failAsync,
    undoAiChange: failAsync,
    restoreStoryboard: failAsync,
    feedback: failAsync,
    addRefs: failAsync,
    removeRef: failAsync,
    refsFromFolder: failAsync,
    rebuild: failAsync,
    editNarration: failAsync,
  reviewScene: failAsync,
  cancelReview: failAsync,
  reviewApplied: failAsync,
  criticLog: failAsync,
  setCriticModel: failAsync,
  stopCriticLoop: failAsync,
  deleteOldScenes: failAsync,
    setStep: failAsync,
    selectSceneVersion: failAsync,
  buildAll: failAsync,
  runQueue: failAsync,
  stopAi: failAsync,
  previewVideo: failAsync,
    allowThirdParty: failAsync,
    confirmStoryboard: failAsync,
    startBuilding: failAsync,
    acceptScene: failAsync,
    unacceptScene: failAsync,
    pause: failAsync,
    resume: failAsync,
    cancel: failAsync,
    makeFinalCut: failAsync,
    reopen: failAsync,
    signIn: failAsync,
    confirmSignedIn: failAsync,
    forgetSession: failAsync,
    chatSend: failAsync,
    chatStop: () => undefined,
    findInterrupted: () => Promise.resolve([]),
    copyOutput: failAsync,
    deleteJob: failAsync,
    dispose: () => undefined
  };
}
