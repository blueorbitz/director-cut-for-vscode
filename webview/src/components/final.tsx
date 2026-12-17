// T8.2 Final cut view.
import type { JobView, StepName, ViewToHost } from '../../../src/shared/protocol';
import { Btn, Icon, Progress, fmtBytes } from './common';

export function FinalView({ job, post, onStep }: { job: JobView; post: (m: ViewToHost) => void; onStep: (s: StepName) => void }) {
  const rendering = job.status === 'rendering';
  const scenes = job.storyboard?.scenes ?? [];
  const accepted = scenes.filter((s) => s.status === 'accepted').length;
  const failedRender = Boolean(job.error) && !rendering && job.output.length === 0 && job.status === 'scenes_review';

  return (
    <section className="view" aria-labelledby="view-title">
      <h2 id="view-title">Final cut</h2>
      <p className="sub">{job.canMakeFinalCut ? 'Every scene is accepted.' : `${accepted} of ${scenes.length} scenes accepted. Accept every scene to unlock the final cut.`}</p>

      <div className="card">
        <div className="card-row">
          <div>
            Render <strong>final.mp4</strong> with subtitles.
          </div>
          <Btn
            disabled={!job.canMakeFinalCut || rendering}
            title={rendering ? 'Rendering now' : !job.canMakeFinalCut ? 'Accept every scene first' : undefined}
            onClick={() => post({ t: 'finalCut' })}
          >
            Make final cut
          </Btn>
        </div>
        {rendering ? (
          <div className="render-progress">
            <div className="hint">{job.run.label ?? 'Rendering'}</div>
            <Progress value={job.run.progress} label="Final cut progress" />
            <div className="actions">
              <Btn variant="danger" icon="debug-stop" onClick={() => post({ t: 'cancel' })}>
                Cancel
              </Btn>
            </div>
          </div>
        ) : null}
      </div>

      {failedRender ? (
        <div className="banner banner-err" role="alert">
          <Icon name="error" />
          <div className="banner-text">
            <strong>The final cut did not finish.</strong> {job.error} The job is back in scene review.
          </div>
          <Btn variant="secondary" onClick={() => onStep('scenes')}>
            Back to scenes
          </Btn>
        </div>
      ) : null}

      <h3>Output</h3>
      {job.output.length === 0 ? (
        <p className="hint">Nothing rendered yet.</p>
      ) : (
        <div className="card">
          <ul className="outputs">
            {job.output.map((f) => (
              <li key={f.name}>
                <Icon name={f.name.endsWith('.mp4') ? 'file-media' : 'file'} />
                <span className="output-name">{f.name}</span>
                <span className="hint">{fmtBytes(f.bytes)}</span>
                <Btn variant="secondary" label={`Open ${f.name}`} onClick={() => post({ t: 'openOutput', name: f.name })}>
                  Open
                </Btn>
              </li>
            ))}
          </ul>
          <div className="actions">
            <Btn variant="secondary" icon="folder-opened" onClick={() => post({ t: 'revealOutput' })}>
              Reveal in Explorer
            </Btn>
            <Btn variant="secondary" icon="copy" onClick={() => post({ t: 'copyOutput' })}>
              Copy to project
            </Btn>
          </div>
        </div>
      )}
    </section>
  );
}
