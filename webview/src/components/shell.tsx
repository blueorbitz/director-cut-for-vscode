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
          </div>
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
