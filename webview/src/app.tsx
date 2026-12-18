// The job panel app. State comes from the host; the only local state is what vscode.setState keeps.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { HostToView, JobView, StepName, ViewToHost } from '../../src/shared/protocol';
import { BriefView } from './components/brief';
import type { BriefForm } from './components/brief';
import { ChatView } from './components/chat';
import { Chip } from './components/common';
import type { ChipTone } from './components/common';
import { FinalView } from './components/final';
import { ScenesView } from './components/scenes';
import { Banners, LiveRegion, ModelBar, StepBar, Toast } from './components/shell';
import { StoryboardView } from './components/storyboard';
import { draftConflicts, initialState, readPersisted, reachedStep, reduce, STATUS_LABEL, tabForKey } from './model';
import type { AppState, Persisted, Tab, ViewMode, VsApi } from './model';

const STATUS_TONE: Record<JobView['status'], ChipTone> = {
  draft: 'mute',
  awaiting_confirmation: 'warn',
  understanding: 'info',
  storyboard_review: 'warn',
  building: 'info',
  paused: 'warn',
  scenes_review: 'warn',
  rendering: 'info',
  done: 'ok',
  failed: 'err',
  cancelled: 'mute'
};

export interface AppProps {
  api: VsApi;
  /** Starting state. Used by server-side tests and the harness; the real host sends 'state'. */
  initial?: AppState;
  initialStep?: StepName;
  initialTab?: Tab;
  initialScene?: string;
  /** 'storyboard' is the storyboard.json editor: the storyboard step only, no step bar and no chat tab. */
  mode?: ViewMode;
  /** Job id from the host page. Kept with setState so the host can restore the panel after a reload. */
  jobId?: string;
}

function isHostMessage(v: unknown): v is HostToView {
  return typeof v === 'object' && v !== null && typeof (v as { t?: unknown }).t === 'string';
}

export function App({ api, initial, initialStep, initialTab, initialScene, mode = 'panel', jobId }: AppProps) {
  const persisted = useMemo(() => readPersisted(api), [api]);
  const [state, dispatch] = useReducer(reduce, initial ?? initialState());
  const [viewStep, setViewStep] = useState<StepName | undefined>(initialStep ?? persisted.step);
  const [tab, setTab] = useState<Tab>(initialTab ?? persisted.tab ?? 'job');
  const [scene, setScene] = useState<string | undefined>(initialScene ?? persisted.scene);
  const [briefDraft, setBriefDraft] = useState<BriefForm | null>((persisted.brief as BriefForm | undefined) ?? null);
  const lastHostStep = useRef<StepName | undefined>(state.job?.step);

  const post = useCallback((m: ViewToHost) => api.postMessage(m), [api]);

  // Host messages and the first 'ready'.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (isHostMessage(e.data)) dispatch(e.data);
    };
    window.addEventListener('message', onMessage);
    api.postMessage({ t: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [api]);

  // Follow the host when it moves the job to another step.
  const job = state.job;
  useEffect(() => {
    if (!job) return;
    if (lastHostStep.current !== job.step) {
      lastHostStep.current = job.step;
      setViewStep(job.step);
    }
  }, [job]);

  // Toasts that are not errors go away on their own.
  const toast = state.toast;
  useEffect(() => {
    if (!toast || toast.level === 'error') return;
    const h = setTimeout(() => dispatch({ t: 'ui/toastClear' }), 6000);
    return () => clearTimeout(h);
  }, [toast]);

  // Persist what must survive a reload.
  const step: StepName | undefined = job ? (viewStep && reachedStep(job, viewStep) ? viewStep : job.step) : undefined;
  useEffect(() => {
    const next: Persisted = { tab };
    const id = jobId ?? job?.id ?? persisted.jobId;
    if (id) next.jobId = id;
    if (step) next.step = step;
    if (scene) next.scene = scene;
    if (state.draft) next.draft = state.draft;
    if (briefDraft) next.brief = briefDraft;
    const prev = readPersisted(api);
    if (prev.scroll !== undefined) next.scroll = prev.scroll;
    api.setState(next);
  }, [api, step, tab, scene, state.draft, briefDraft, jobId, job?.id, persisted.jobId]);

  // Restore the draft once, and the scroll position once the first state has rendered.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    if (persisted.draft && !state.draft) dispatch({ t: 'ui/draftEdit', scenes: persisted.draft.scenes, base: persisted.draft.base });
    restored.current = true;
  }, [persisted, state.draft]);
  const scrolled = useRef(false);
  useEffect(() => {
    if (!job || scrolled.current) return;
    scrolled.current = true;
    if (persisted.scroll) window.scrollTo(0, persisted.scroll);
  }, [job, persisted]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => api.setState({ ...readPersisted(api), scroll: window.scrollY }), 150);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('scroll', onScroll);
    };
  }, [api]);

  const pickStep = (s: StepName) => {
    setViewStep(s);
    setTab('job');
    post({ t: 'setStep', step: s });
  };

  return (
    <div className="app">
      <LiveRegion text={state.live.text} n={state.live.n} />
      {!job ? (
        <p className="hint" role="status">
          Loading the job...
        </p>
      ) : (
        <>
          <header className="head">
            <h1>{job.title}</h1>
            <Chip tone={STATUS_TONE[job.status]} icon={job.status === 'building' || job.status === 'rendering' || job.status === 'understanding' ? 'sync' : undefined}>
              {STATUS_LABEL[job.status]}
            </Chip>
            <ModelBar model={state.model} source={state.modelSource} post={post} />
            {mode === 'storyboard' ? null : (
            <div
              className="tabs"
              role="tablist"
              aria-label="Panel"
              onKeyDown={(e) => {
                const next = tabForKey(tab, e.key);
                if (!next) return;
                e.preventDefault();
                setTab(next);
                document.getElementById(`tab-${next}`)?.focus();
              }}
            >
              <button type="button" role="tab" id="tab-job" tabIndex={tab === 'job' ? 0 : -1} aria-selected={tab === 'job'} aria-controls="panel-main" onClick={() => setTab('job')}>
                Job
              </button>
              <button type="button" role="tab" id="tab-chat" tabIndex={tab === 'chat' ? 0 : -1} aria-selected={tab === 'chat'} aria-controls="panel-main" onClick={() => setTab('chat')}>
                Chat
              </button>
            </div>
            )}
          </header>
          {state.toast ? <Toast toast={state.toast} onClose={() => dispatch({ t: 'ui/toastClear' })} /> : null}
          <Banners job={job} post={post} />
          {mode === 'storyboard' ? (
            <main id="panel-main">
              <StoryboardView job={job} draft={state.draft} conflict={draftConflicts(state)} dispatch={dispatch} post={post} />
            </main>
          ) : (
          <main id="panel-main" role="tabpanel" aria-labelledby={tab === 'job' ? 'tab-job' : 'tab-chat'}>
            {tab === 'chat' ? (
              <ChatView entries={state.chat} streaming={state.streaming} model={state.model} post={post} />
            ) : (
              <>
                <StepBar job={job} current={step ?? job.step} onPick={pickStep} />
                {step === 'brief' ? <BriefView job={job} post={post} onDraft={setBriefDraft} {...(briefDraft ? { initialForm: briefDraft } : {})} /> : null}
                {step === 'storyboard' ? <StoryboardView job={job} draft={state.draft} conflict={draftConflicts(state)} dispatch={dispatch} post={post} /> : null}
                {step === 'scenes' ? <ScenesView job={job} selected={scene} onSelect={setScene} post={post} /> : null}
                {step === 'final' ? <FinalView job={job} post={post} onStep={pickStep} /> : null}
              </>
            )}
          </main>
          )}
        </>
      )}
    </div>
  );
}
