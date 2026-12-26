// Review with AI on the scene view (scene-polish R1, R3, R11): the feedback box with the Review button, the result of the
// last review, and the two model chips. It uses the buttons, chips, text area and hint line the scene view already has.
import { useEffect, useRef, useState } from 'react';
import { MAX_FEEDBACK_IMAGES, type FeedbackImage, type JobView, type ReviewView, type SceneView, type ViewToHost, type VisionView } from '../../../src/shared/protocol';
import { Btn, Chip, Icon } from './common';

type Post = (m: ViewToHost) => void;

const VISION_ICON: Record<VisionView, string> = { vision: 'eye', none: 'eye-closed', unknown: 'question' };
const VISION_WORDS: Record<VisionView, string> = { vision: 'vision', none: 'no vision', unknown: 'vision unknown' };

/** Who builds and who reviews. The critic chip opens the picker. */
export function CriticChips({ job, post }: { job: JobView; post: Post }) {
  const c = job.critic;
  if (!c) return null;
  if (c.modelsLoading) {
    return (
      <div className="critic-chips">
        <span className="hint">
          <Icon name="loading" spin /> Loading models...
        </span>
        <span className="hint">
          {c.calls} of {c.maxCalls} reviews used
        </span>
      </div>
    );
  }
  return (
    <div className="critic-chips">
      {c.builder ? (
        <Chip tone="mute" icon={VISION_ICON[c.builder.vision]}>
          Builder: {c.builder.name} ({VISION_WORDS[c.builder.vision]})
        </Chip>
      ) : null}
      <Btn
        variant="secondary"
        icon={c.critic ? VISION_ICON[c.critic.vision] : 'sparkle'}
        title="Pick the model that reviews scenes for this video. One that can see images works best."
        onClick={() => post({ t: 'pickCriticModel' })}
      >
        {c.critic ? `Critic: ${c.critic.name} (${VISION_WORDS[c.critic.vision]})` : 'Pick a critic model'}
      </Btn>
      <span className="hint">
        {c.calls} of {c.maxCalls} reviews used
      </span>
    </div>
  );
}

/**
 * Only when the automatic loop is on (directorsCut.critic.autoLoop): the review count of the scene and of the job, why the
 * loop stopped, and Pause (the job's own pause: queued feedback waits) and Stop (no more rounds for this video).
 */
function LoopLine({ critic, scene, job, post, running }: { critic: NonNullable<JobView['critic']>; scene: SceneView; job: JobView; post: Post; running: boolean }) {
  const mine = critic.scenes?.[scene.id];
  const rounds = mine?.rounds ?? 0;
  const max = mine?.maxRounds ?? 2;
  const stopped = critic.loopStopped || critic.calls >= critic.maxCalls;
  return (
    <div className="loop-line" role="status" aria-label="Automatic critic loop">
      <Icon name="sync" />
      <span>
        Automatic review: Review {rounds} of {max} for this scene, Job {critic.calls} of {critic.maxCalls}.
      </span>
      {critic.loopStopped ? <span className="hint">Stopped: you pressed Stop.</span> : mine?.stop ? <span className="hint">Stopped: {mine.stop}.</span> : null}
      {!stopped && (job.run.live || running) ? (
        <>
          {job.run.paused ? (
            <Btn variant="secondary" icon="debug-continue" onClick={() => post({ t: 'resume' })}>
              Resume
            </Btn>
          ) : (
            <Btn variant="secondary" icon="debug-pause" onClick={() => post({ t: 'pause' })}>
              Pause
            </Btn>
          )}
        </>
      ) : null}
      {!critic.loopStopped ? (
        <Btn variant="secondary" icon="debug-stop" title="No more automatic reviews for this video. Feedback already queued still runs." onClick={() => post({ t: 'stopCriticLoop' })}>
          Stop the loop
        </Btn>
      ) : null}
    </div>
  );
}

function Thumbs({ uris, label }: { uris?: string[]; label: string }) {
  if (!uris?.length) return null;
  return (
    <div className="ref-images" aria-label={label}>
      {uris.map((u, i) => (
        <div key={u} className="ref-image">
          <img src={u} alt={`${label} ${i + 1}`} />
        </div>
      ))}
    </div>
  );
}

/** What the user sent and what came of it: feedback still queued, and the feedback the shown version was built from. */
function FeedbackHistory({ scene }: { scene: SceneView }) {
  const queued = scene.queuedFeedback ?? [];
  const built = scene.builtFrom;
  if (!queued.length && !built) return null;
  return (
    <>
      {queued.map((q, i) => (
        <div key={`q${i}`} className="review-box feedback-sent" role="status" aria-label={`Queued feedback ${i + 1}`}>
          <div className="review-line">
            <Icon name="clock" /> <strong>{q.byCritic ? 'Critic feedback waiting to run' : 'Your feedback, waiting to run'}</strong>
          </div>
          <blockquote className="feedback-text">{q.text}</blockquote>
          <Thumbs uris={q.imageUris} label="Screenshot sent" />
        </div>
      ))}
      {built ? (
        <div className="review-box feedback-sent" role="status" aria-label={`Feedback behind version ${built.version}`}>
          <div className="review-line">
            <Icon name="history" /> <strong>Version {built.version} was built from {built.byCritic ? 'critic' : 'your'} feedback</strong>
          </div>
          <blockquote className="feedback-text">{built.text}</blockquote>
          <Thumbs uris={built.imageUris} label="Screenshot sent" />
          {built.changes?.length ? (
            <>
              <div className="review-line">
                <strong>What the builder says it changed:</strong>
              </div>
              <ul className="feedback-changes">
                {built.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </>
          ) : (
            <div className="hint">
              <Icon name="info" /> The builder did not say what it changed. Use Compare versions to check.
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}

export type RefPick = FeedbackImage & { url: string; key: string };
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Reads pasted or picked files into pictures for the feedback. Returns why some were left out, or ''. */
export async function readImages(files: File[], room: number, cap = MAX_FEEDBACK_IMAGES): Promise<{ picks: RefPick[]; skipped: string }> {
  const picks: RefPick[] = [];
  const why: string[] = [];
  for (const f of files) {
    if (f.type !== 'image/png' && f.type !== 'image/jpeg') {
      why.push(`${f.name || 'a file'} is not PNG or JPEG`);
      continue;
    }
    if (f.size > MAX_IMAGE_BYTES) {
      why.push(`${f.name || 'an image'} is over 6 MB`);
      continue;
    }
    if (picks.length >= room) {
      why.push(`only ${cap} images fit`);
      break;
    }
    const url = await new Promise<string>((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => fail(r.error);
      r.readAsDataURL(f);
    });
    picks.push({ mime: f.type, base64: url.slice(url.indexOf(',') + 1), name: f.name || 'pasted image', url, key: `${Date.now()}-${Math.random()}` });
  }
  return { picks, skipped: why.join('; ') };
}

/** What happens to attached screenshots, from the two model chips. */
function imagesNote(c: JobView['critic']): string {
  if (!c || c.modelsLoading) return '';
  if (c.builder && c.builder.vision !== 'none') return `The builder (${c.builder.name}) sees the images.`;
  if (c.critic && c.critic.vision !== 'none') return `The builder can't see images. The critic (${c.critic.name}) will describe them for it. That uses one review.`;
  return "No model here can see images. Pick a critic with vision, or they won't be read.";
}

export function FeedbackField({ scene, job, post, locked }: { scene: SceneView; job: JobView; post: Post; locked: boolean }) {
  const [feedback, setFeedback] = useState('');
  const [images, setImages] = useState<RefPick[]>([]);
  const [imageError, setImageError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const addImages = async (files: File[]): Promise<void> => {
    const { picks, skipped } = await readImages(files, MAX_FEEDBACK_IMAGES - images.length);
    setImageError(skipped ? `Left out: ${skipped}.` : '');
    if (picks.length) setImages((now) => [...now, ...picks].slice(0, MAX_FEEDBACK_IMAGES));
  };
  // The review number waiting for the user to choose Replace, Add to end or Discard (R1.3).
  const [choice, setChoice] = useState<number | undefined>();
  // The last finished review, kept while the host forgets it, so its score and links stay beside the box.
  const [shown, setShown] = useState<ReviewView | undefined>();
  const handled = useRef<number | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  const review = scene.review;
  const running = review?.state === 'running';

  useEffect(() => {
    if (review?.state === 'running') setShown(undefined);
    if (review?.state !== 'ready' || review.n === undefined || review.draft === undefined) return;
    if (handled.current === review.n) return;
    handled.current = review.n;
    setShown(review);
    if (feedback.trim() === '') {
      setFeedback(review.draft);
      post({ t: 'reviewApplied', sceneId: scene.id, n: review.n });
      box.current?.focus();
    } else setChoice(review.n);
  }, [review?.state, review?.n]);

  const draft = review?.state === 'ready' ? review.draft : shown?.draft;
  const answer = (how: 'replace' | 'add' | 'discard'): void => {
    const n = choice;
    if (n === undefined) return;
    if (how === 'replace' && draft !== undefined) setFeedback(draft);
    if (how === 'add' && draft !== undefined) setFeedback(`${feedback.trimEnd()}\n${draft}`);
    setChoice(undefined);
    post({ t: 'reviewApplied', sceneId: scene.id, n });
    if (how !== 'discard') box.current?.focus();
  };

  const critic = job.critic;
  const noWork = scene.version < 1;
  const reviewOff = critic?.enabled === false;
  const atLimit = critic ? critic.calls >= critic.maxCalls : false;
  const reviewTitle = noWork
    ? 'Build the scene first'
    : reviewOff
      ? 'The critic is turned off in the settings'
      : atLimit
        ? `Job limit of ${critic?.maxCalls} reviews reached. Raise directorsCut.critic.maxCallsPerJob.`
        : choice !== undefined
          ? 'Answer the critic draft first'
          : 'A model looks at the scene and writes feedback here for you to edit';
  const logs = scene.criticLogs ?? [];
  const lastLog = logs[logs.length - 1];

  return (
    <div className="field">
      <CriticChips job={job} post={post} />
      {shown ? (
        <div className={`review-box${shown.mode === 'text' ? ' review-note' : ''}`} role="status">
          <div className="review-line">
            {shown.mode === 'text' ? (
              <>
                <strong>The critic did not see the picture.</strong> <span>It read the layout checks and the code. No score.</span>
              </>
            ) : (
              <>
                <strong>Score {shown.score ?? '?'} of 10.</strong> <span>{shown.summary}</span>
              </>
            )}
          </div>
          {(shown.notes ?? []).map((n) => (
            <div key={n} className="hint">
              {n}
            </div>
          ))}
          <div className="review-links">
            {logs.map((n) => (
              <button key={n} type="button" className="link" onClick={() => post({ t: 'openCriticLog', sceneId: scene.id, n })}>
                Critic log (critic-{n}.json)
              </button>
            ))}
            {lastLog !== undefined ? (
              <button type="button" className="link" onClick={() => post({ t: 'copyCriticPrompt', sceneId: scene.id, n: lastLog })}>
                Copy critic prompt
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {review?.state === 'failed' ? (
        <div className="review-box review-error" role="alert">
          <div className="review-line">
            <strong>The review did not run.</strong> <span>{review.error}</span>
          </div>
        </div>
      ) : null}
      <FeedbackHistory scene={scene} />
      <label htmlFor={`fb-${scene.id}`}>Feedback for this scene</label>
      <textarea
        id={`fb-${scene.id}`}
        ref={box}
        rows={4}
        placeholder="For example: slow the cursor down and zoom into the card form. Paste a screenshot here (Ctrl+V) to show how the real app looks."
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
          if (files.length === 0) return; // plain text pastes as usual
          e.preventDefault();
          void addImages(files);
        }}
      />
      {images.length ? (
        <div className="ref-images" aria-label="Attached screenshots">
          {images.map((img, i) => (
            <div key={img.key} className="ref-image">
              <img src={img.url} alt={`Screenshot ${i + 1}: ${img.name ?? ''}`} />
              <button type="button" title="Remove this image" aria-label={`Remove screenshot ${i + 1}`} onClick={() => setImages((now) => now.filter((x) => x.key !== img.key))}>
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {images.length ? (
        <div className="hint">
          <Icon name="info" /> {imagesNote(critic)}
        </div>
      ) : null}
      {imageError ? (
        <div className="hint" role="alert">
          <Icon name="warning" /> {imageError}
        </div>
      ) : null}
      {choice !== undefined ? (
        <div className="review-choice" role="group" aria-label="The critic wrote feedback">
          <span>The critic wrote feedback. Your text stays until you choose.</span>
          <Btn variant="secondary" onClick={() => answer('replace')}>
            Replace
          </Btn>
          <Btn variant="secondary" onClick={() => answer('add')}>
            Add to end
          </Btn>
          <Btn variant="secondary" onClick={() => answer('discard')}>
            Discard
          </Btn>
        </div>
      ) : null}
      <div className="actions">
        <Btn
          variant="secondary"
          icon="comment"
          disabled={!feedback.trim() || locked}
          title={!feedback.trim() ? 'Write some feedback first' : undefined}
          onClick={() => {
            const sent = images.map(({ mime, base64, name }) => ({ mime, base64, ...(name ? { name } : {}) }));
            post({ t: 'feedback', sceneId: scene.id, text: feedback.trim(), ...(sent.length ? { images: sent } : {}) });
            setFeedback('');
            setImages([]);
            setImageError('');
          }}
        >
          Send feedback
        </Btn>
        <Btn
          variant="secondary"
          icon="file-media"
          disabled={locked || images.length >= MAX_FEEDBACK_IMAGES}
          title={images.length >= MAX_FEEDBACK_IMAGES ? `At most ${MAX_FEEDBACK_IMAGES} images` : 'Attach a screenshot of the real app. You can also paste one into the box (Ctrl+V).'}
          onClick={() => fileInput.current?.click()}
        >
          Add image
        </Btn>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg"
          multiple
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) void addImages(files);
          }}
        />
        {running ? (
          <>
            <Btn variant="secondary" icon="loading" disabled>
              Reviewing...
            </Btn>
            <Btn variant="secondary" icon="debug-stop" onClick={() => post({ t: 'cancelReview', sceneId: scene.id })}>
              Stop
            </Btn>
          </>
        ) : (
          <Btn variant="secondary" icon="sparkle" disabled={noWork || reviewOff || atLimit || choice !== undefined} title={reviewTitle} onClick={() => post({ t: 'reviewScene', sceneId: scene.id })}>
            Review with AI
          </Btn>
        )}
        <span className="hint">{running ? 'The critic is looking at the scene.' : 'Only this scene is rebuilt. The old version is kept.'}</span>
      </div>
      {critic?.autoLoop ? <LoopLine critic={critic} scene={scene} job={job} post={post} running={running} /> : null}
      {critic && !critic.critic && !critic.modelsLoading && !running ? (
        <div className="hint">
          <Icon name="info" /> No critic is set. Pick a model with the critic button, ideally one that can see images, then press Review with AI.
        </div>
      ) : null}
    </div>
  );
}
