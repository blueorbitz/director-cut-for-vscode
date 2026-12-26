// Reference images of the storyboard: pictures of the real product, for the whole video or for one scene. Same pieces as the
// feedback screenshots in review.tsx (thumbnails, the same file reader and limits, the same paste handling).
import { useRef, useState, type ReactNode } from 'react';
import { MAX_PROJECT_REFS, MAX_SCENE_REFS, type JobView, type RefsUsedView, type RefView, type ViewToHost } from '../../../src/shared/protocol';
import { Btn, Chip, Icon } from './common';
import { readImages } from './review';

type Post = (m: ViewToHost) => void;

interface RefsEditorProps {
  refs: RefView[];
  /** Missing: the whole video. */
  sceneId?: string;
  locked: boolean;
  post: Post;
  /** Short name of what the pictures belong to, for labels. */
  what: string;
  /** Buttons and notes shown after Add image and Paste. */
  children?: ReactNode;
  /** Shown before the thumbnails (a chip). */
  lead?: ReactNode;
  /** The reason the pictures cannot be added right now, shown as the button tooltip. */
  blocked?: string;
}

/** Thumbnails with a remove button each, and the Add image and Paste buttons. Pasting (Ctrl+V) works anywhere inside it. */
export function RefsEditor({ refs, sceneId, locked, post, what, children, lead, blocked }: RefsEditorProps) {
  const cap = sceneId ? MAX_SCENE_REFS : MAX_PROJECT_REFS;
  const full = refs.length >= cap;
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const off = locked || full || Boolean(blocked);
  const why = blocked ?? (full ? `At most ${cap} images` : undefined);

  const add = async (files: File[]): Promise<void> => {
    if (off) return;
    const { picks, skipped } = await readImages(files, cap - refs.length, cap);
    setError(skipped ? `Left out: ${skipped}.` : '');
    if (!picks.length) return;
    const images = picks.map(({ mime, base64, name }) => ({ mime, base64, ...(name ? { name } : {}) }));
    post({ t: 'addRefs', ...(sceneId ? { sceneId } : {}), images });
  };
  const paste = async (): Promise<void> => {
    // The clipboard API is not always open to a webview. Then Ctrl+V on the box still works.
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) files.push(new File([await item.getType(type)], 'pasted image', { type }));
      }
      if (files.length) return void (await add(files));
      setError('There is no image on the clipboard.');
    } catch {
      setError('Click in this box and press Ctrl+V to paste an image.');
      box.current?.focus();
    }
  };

  return (
    <div
      ref={box}
      className="refs-box"
      tabIndex={-1}
      aria-label={`Reference images for ${what}`}
      onPaste={(e) => {
        const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
        if (files.length === 0) return;
        e.preventDefault();
        void add(files);
      }}
    >
      {refs.length || lead ? (
        <div className="ref-images" aria-label={`Reference images for ${what}`}>
          {lead}
          {refs.map((r, i) => (
            <div key={r.name} className="ref-image">
              <img src={r.uri} alt={`Reference ${i + 1} for ${what}`} />
              <button type="button" title="Remove this image" aria-label={`Remove reference ${i + 1} from ${what}`} disabled={locked} onClick={() => post({ t: 'removeRef', ...(sceneId ? { sceneId } : {}), name: r.name })}>
                <Icon name="close" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="actions">
        <Btn variant="secondary" icon="add" disabled={off} title={why ?? 'Add a screenshot of the real app (PNG or JPEG).'} onClick={() => fileInput.current?.click()}>
          Add image
        </Btn>
        <Btn variant="secondary" icon="clippy" disabled={off} title={why ?? 'Paste an image from the clipboard. Ctrl+V works too.'} onClick={() => void paste()}>
          Paste (Ctrl+V)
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
            if (files.length) void add(files);
          }}
        />
        {children}
      </div>
      {error ? (
        <div className="hint" role="alert">
          <Icon name="warning" /> {error}
        </div>
      ) : null}
    </div>
  );
}

/** Storyboard step: the references of the whole video. */
export function ProjectRefs({ job, locked, post }: { job: JobView; locked: boolean; post: Post }) {
  const refs = job.refs ?? [];
  return (
    <div className="card" role="group" aria-labelledby="project-refs-title" data-testid="project-refs">
      <h3 id="project-refs-title">References for the whole video</h3>
      <p className="hint">Used by every scene unless it has its own. The scene builder looks at them to match the real app.</p>
      <RefsEditor refs={refs} locked={locked} post={post} what="the whole video">
        <Btn
          variant="secondary"
          icon="folder"
          disabled={locked || refs.length >= MAX_PROJECT_REFS}
          title="Copy the images in .director-cut/reference into this video"
          onClick={() => post({ t: 'refsFromFolder' })}
        >
          Use folder .director-cut/reference
        </Btn>
      </RefsEditor>
    </div>
  );
}

/** Storyboard step: the references of one scene, and a chip for the project's. */
export function SceneRefs({ job, sceneId, number, locked, post, saved }: { job: JobView; sceneId: string; number: number; locked: boolean; post: Post; saved: boolean }) {
  const own = job.storyboard?.scenes.find((s) => s.id === sceneId)?.refs ?? [];
  const projectCount = job.refs?.length ?? 0;
  return (
    <div className="scene-refs" data-testid={`scene-refs-${sceneId}`}>
      <div className="field-label">References:</div>
      <RefsEditor
        refs={own}
        sceneId={sceneId}
        locked={locked}
        post={post}
        what={`scene ${number}`}
        blocked={saved ? undefined : 'Save the storyboard first. A new scene has no place for pictures yet.'}
        lead={projectCount ? <Chip tone="info" icon="images">+ {projectCount} from the project</Chip> : undefined}
      />
      {own.length || projectCount ? <div className="hint">This scene&apos;s own images come first. Project images are added after them.</div> : null}
    </div>
  );
}

/** Scene view: how many references the builder gets and in what form. */
export function RefsUsed({ used }: { used?: RefsUsedView }) {
  if (!used) return null;
  const total = used.scene + used.project;
  const how =
    used.how === undefined
      ? ''
      : used.how === 'images'
      ? 'Sent as images'
      : used.how === 'notes'
        ? `Described once by ${used.by ?? 'the critic model'}, notes kept for the job`
        : 'Not read: no model here can see images';
  return (
    <div className="refs-used" data-testid="refs-used">
      <span>
        References used: {total} ({used.scene} scene, {used.project} project)
      </span>{' '}
      {how ? (
        <Chip tone={used.how === 'unread' ? 'warn' : 'info'} icon={used.how === 'unread' ? 'warning' : 'eye'}>
          {how}
        </Chip>
      ) : null}
    </div>
  );
}
