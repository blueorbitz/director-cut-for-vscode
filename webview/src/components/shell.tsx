// App shell pieces: step bar, live region, banners, toast.
import type { JobView, StepName, ViewToHost } from '../../../src/shared/protocol';
import { STEP_LABEL } from '../model';
import type { ToastView } from '../model';
import { Btn, Icon } from './common';

type Post = (m: ViewToHost) => void;

const STEP_ORDER: StepName[] = ['brief', 'storyboard', 'scenes', 'final'];

const LOCK_REASON: Record<StepName, string> = {
  brief: '',
  storyboard: 'Locked until the crew has written a storyboard.',
  scenes: 'Locked until you confirm the storyboard.',
  final: 'Locked until every scene is accepted.'
};

export function stepLockReason(job: JobView, step: StepName): string | undefined {
  return job.steps[step] === 'locked' ? LOCK_REASON[step] : undefined;
}

export function StepBar({ job, current, onPick }: { job: JobView; current: StepName; onPick: (s: StepName) => void }) {
  return (
    <nav className="steps" aria-label="Steps">
      <ol>
        {STEP_ORDER.map((s, i) => {
          const reason = stepLockReason(job, s);
          const locked = reason !== undefined;
          const isCur = s === current;
          const done = !locked && !isCur;
          return (
            <li key={s}>
              <button
                type="button"
                className={`step${isCur ? ' current' : ''}${locked ? ' locked' : ''}${done ? ' reached' : ''}`}
                aria-current={isCur ? 'step' : undefined}
                aria-disabled={locked ? 'true' : undefined}
                aria-describedby={locked ? `step-why-${s}` : undefined}
                title={reason}
                onClick={() => {
                  if (!locked) onPick(s);
                }}
              >
                <span className="step-num">{done ? <Icon name="check" /> : locked ? <Icon name="lock" /> : i + 1}</span>
                <span className="step-name">{STEP_LABEL[s]}</span>
              </button>
              {locked ? (
                <span className="sr-only" id={`step-why-${s}`}>
                  {reason}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function LiveRegion({ text, n }: { text: string; n: number }) {
  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-n={n}>
      {text}
    </div>
  );
}

export function Banners({ job, post }: { job: JobView; post: Post }) {
  const run = job.run;
  return (
    <div className="banners">
      {job.error ? (
        <div className="banner banner-err" role="alert">
          <Icon name="error" />
          <div className="banner-text">
            <strong>Something went wrong.</strong> {job.error}
            {job.status === 'failed' ? <div className="hint">Fix the brief or pick another model at the top, then try again.</div> : null}
          </div>
          {job.status === 'failed' ? (
            <Btn icon="refresh" onClick={() => post({ t: 'retry' })}>
              Try again
            </Btn>
          ) : null}
        </div>
      ) : null}
      {job.oldScenes?.length ? (
        <div className="banner banner-warn" role="alert" data-testid="old-scenes">
          <Icon name="history" />
          <div className="banner-text">
            <strong>This job has scenes from the old video format.</strong> They must be rebuilt before the final cut: {job.oldScenes.join(', ')}.
          </div>
          <Btn variant="secondary" icon="trash" disabled={job.run.live} title={job.run.live ? 'Wait for the running work to finish' : undefined} onClick={() => post({ t: 'deleteOldScenes' })}>
            Delete old scenes
          </Btn>
        </div>
      ) : null}
      {job.status === 'cancelled' ? (
        <div className="banner banner-warn">
          <Icon name="circle-slash" />
          <div className="banner-text">
            <strong>This job was cancelled.</strong> Its brief, storyboard and scenes are kept.
          </div>
          <Btn variant="secondary" icon="refresh" onClick={() => post({ t: 'retry' })}>
            Start again
          </Btn>
        </div>
      ) : null}
      {run.interrupted ? (
        <div className="banner banner-warn">
          <Icon name="debug-disconnect" />
          <div className="banner-text">
            <strong>The last run was interrupted.</strong> Finished scenes are kept.
          </div>
          <Btn variant="secondary" onClick={() => post({ t: 'resume' })}>
            Resume
          </Btn>
        </div>
      ) : null}
      {run.needsSignIn ? (
        <div className="banner banner-warn">
          <Icon name="account" />
          <div className="banner-text">
            <strong>Sign-in needed.</strong> Sign in once in the browser window. The crew never sees your password.
          </div>
          <Btn variant="secondary" onClick={() => post({ t: 'signIn' })}>
            Sign in
          </Btn>
        </div>
      ) : null}
      {run.needsUrlConfirm ? (
        <div className="banner banner-warn" role="alert">
          <Icon name="globe" />
          <div className="banner-text">
            <strong>Allow this address?</strong> The crew wants to open <code>{run.needsUrlConfirm}</code>. It is not your project or localhost.
          </div>
          <Btn variant="secondary" onClick={() => post({ t: 'denyUrl' })}>
            Do not allow
          </Btn>
          <Btn onClick={() => post({ t: 'allowUrl' })}>Allow</Btn>
        </div>
      ) : null}
      {run.holdReason && !run.needsSignIn && !run.needsUrlConfirm ? (
        <div className="banner banner-warn" role="alert">
          <Icon name="debug-pause" />
          <div className="banner-text">
            <strong>The crew is waiting for you.</strong> {run.holdReason}
          </div>
          <Btn onClick={() => post({ t: 'resume' })}>Resume</Btn>
        </div>
      ) : null}
      {job.status === 'building' && !run.live ? (
        <div className="banner banner-info">
          <Icon name="debug-start" />
          <div className="banner-text">
            <strong>Nothing is running.</strong> The storyboard is confirmed, but no build is in progress.
          </div>
          <Btn disabled={!job.canStartBuilding} title={job.canStartBuilding ? undefined : 'Cannot start right now'} onClick={() => post({ t: 'startBuilding' })}>
            Start building
          </Btn>
        </div>
      ) : null}
    </div>
  );
}

export function Toast({ toast, onClose }: { toast: ToastView; onClose: () => void }) {
  const icon = toast.level === 'error' ? 'error' : toast.level === 'warn' ? 'warning' : 'info';
  return (
    <div className={`toast toast-${toast.level}`} role={toast.level === 'error' ? 'alert' : 'status'}>
      <Icon name={icon} />
      <span className="toast-text">{toast.text}</span>
      <Btn variant="secondary" icon="close" label="Dismiss message" onClick={onClose} />
    </div>
  );
}

/**
 * The model the crew uses, on every step. Always visible, always clickable: a change applies to the next step.
 * picked: the user chose it. default: the configured fallback. none: nothing yet.
 */
export function ModelBar({ model, source, post }: { model?: string | undefined; source?: 'picked' | 'default' | 'none' | undefined; post: Post }) {
  const none = !model || source === 'none';
  const label = none ? 'No model selected' : source === 'default' ? `${model} (default)` : model;
  const hint = none
    ? 'Choose the model the crew uses. It applies to the next step.'
    : source === 'default'
      ? 'You have not picked a model, so the default from settings is used. Click to pick one for this job.'
      : 'The model the crew uses. Click to change it. A change applies to the next step.';
  return (
    <button
      type="button"
      className={`model-chip model-bar${none ? ' model-none' : ''}`}
      onClick={() => post({ t: 'pickModel' })}
      title={hint}
      aria-label={`Model: ${label}. Change model.`}
      data-source={none ? 'none' : (source ?? 'picked')}
    >
      <Icon name={none ? 'warning' : 'check'} />
      <span>{label}</span>
      <Icon name="chevron-down" />
    </button>
  );
}
