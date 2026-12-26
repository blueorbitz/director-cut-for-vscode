// Reference images for the storyboard: pictures of the real product the user chose for the whole video or for one scene.
// They live inside the job so it stays self-contained:
//   <jobDir>/refs/project/<file>                          for the whole video
//   <jobDir>/scenes/<id>/refs-storyboard/<file>           for one scene (feedback screenshots stay in scenes/<id>/refs)
//   <jobDir>/refs.json                                    {"project": [names], "scenes": {"<id>": [names]}}
// The folder .director-cut/reference is only read: "Use folder" copies its images in.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathExists, readJsonFile, writeJsonAtomic } from '../core/fsAtomic';
import { MAX_PROJECT_REFS, MAX_SCENE_REFS, type FeedbackImage } from '../shared/protocol';

export const REFS_FILE = 'refs.json';
export const SCENE_REFS_DIR = 'refs-storyboard';
const MAX_REF_BYTES = 6 * 1024 * 1024;
const NAME_RE = /^[\w.-]{1,160}$/;

export interface RefIndex {
  project: string[];
  scenes: Record<string, string[]>;
}

/** A refusal the user should read (cap reached, not a picture). */
export class RefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefError';
  }
}

/** What the references code needs from the store. */
export interface RefPaths {
  jobDir(jobId: string): string;
  sceneRoot(jobId: string, sceneId: string): string;
}

export function capFor(sceneId: string | undefined): number {
  return sceneId ? MAX_SCENE_REFS : MAX_PROJECT_REFS;
}

export function projectRefsDir(store: RefPaths, jobId: string): string {
  return path.join(store.jobDir(jobId), 'refs', 'project');
}

export function sceneRefsDir(store: RefPaths, jobId: string, sceneId: string): string {
  return path.join(store.sceneRoot(jobId, sceneId), SCENE_REFS_DIR);
}

function dirFor(store: RefPaths, jobId: string, sceneId: string | undefined): string {
  return sceneId ? sceneRefsDir(store, jobId, sceneId) : projectRefsDir(store, jobId);
}

/** The PNG or JPEG kind of some bytes, or undefined. */
export function sniffImage(bytes: Uint8Array): 'png' | 'jpg' | undefined {
  if (bytes.length > 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return undefined;
}

function cleanList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && NAME_RE.test(x)) : [];
}

export async function readRefIndex(store: RefPaths, jobId: string): Promise<RefIndex> {
  const raw = (await readJsonFile(path.join(store.jobDir(jobId), REFS_FILE)).catch(() => undefined)) as { project?: unknown; scenes?: unknown } | undefined;
  const scenes: Record<string, string[]> = {};
  if (raw && typeof raw.scenes === 'object' && raw.scenes !== null) {
    for (const [id, list] of Object.entries(raw.scenes as Record<string, unknown>)) {
      const names = cleanList(list);
      if (names.length) scenes[id] = names;
    }
  }
  return { project: cleanList(raw?.project), scenes };
}

async function writeRefIndex(store: RefPaths, jobId: string, index: RefIndex): Promise<void> {
  await writeJsonAtomic(path.join(store.jobDir(jobId), REFS_FILE), index);
}

/** One change at a time per job, so two quick pastes cannot lose each other's entry in refs.json. */
const chains = new Map<string, Promise<unknown>>();
function serial<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(jobId) ?? Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => undefined);
  chains.set(jobId, tail);
  void tail.then(() => {
    if (chains.get(jobId) === tail) chains.delete(jobId);
  });
  return run;
}

export interface AddResult {
  added: string[];
  /** Pictures left out: over the cap, too big or not a PNG or JPEG. */
  skipped: string[];
}

function listOf(index: RefIndex, sceneId: string | undefined): string[] {
  return sceneId ? (index.scenes[sceneId] ??= []) : index.project;
}

/** Adds pictures from the panel (upload or paste). Throws RefError when nothing fits. */
export function addRefImages(store: RefPaths, jobId: string, sceneId: string | undefined, images: readonly FeedbackImage[], stamp: string): Promise<AddResult> {
  return serial(jobId, async () => {
    const index = await readRefIndex(store, jobId);
    const list = listOf(index, sceneId);
    const cap = capFor(sceneId);
    const room = cap - list.length;
    if (room <= 0) throw new RefError(`This ${sceneId ? 'scene' : 'video'} already has ${cap} reference images. Remove one first.`);
    const dir = dirFor(store, jobId, sceneId);
    await fsp.mkdir(dir, { recursive: true });
    const result: AddResult = { added: [], skipped: [] };
    for (const [i, img] of images.entries()) {
      const bytes = Buffer.from(img.base64, 'base64');
      const kind = sniffImage(bytes);
      if (!kind) {
        result.skipped.push(`image ${i + 1} is not a PNG or JPEG`);
        continue;
      }
      if (bytes.length > MAX_REF_BYTES) {
        result.skipped.push(`image ${i + 1} is over 6 MB`);
        continue;
      }
      if (result.added.length >= room) {
        result.skipped.push(`only ${cap} images fit`);
        break;
      }
      const name = `ref-${stamp}-${randomBytes(3).toString('hex')}.${kind}`;
      await fsp.writeFile(path.join(dir, name), bytes);
      list.push(name);
      result.added.push(name);
    }
    if (result.added.length === 0) throw new RefError(`No image was added: ${result.skipped.join('; ') || 'nothing to add'}.`);
    await writeRefIndex(store, jobId, index);
    return result;
  });
}

/** Copies the images of a folder (read only) into the project references. Names already copied are skipped. */
export function addRefsFromFolder(store: RefPaths, jobId: string, folder: string): Promise<AddResult & { found: number }> {
  return serial(jobId, async () => {
    const files = (await fsp.readdir(folder).catch(() => [] as string[])).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort((a, b) => a.localeCompare(b));
    const index = await readRefIndex(store, jobId);
    const dir = projectRefsDir(store, jobId);
    const result: AddResult & { found: number } = { added: [], skipped: [], found: files.length };
    if (files.length === 0) return result;
    const have = new Set(index.project);
    for (const f of files) {
      const name = `folder-${f.replace(/[^\w.-]/g, '_')}`.slice(0, 160);
      if (have.has(name)) continue;
      if (index.project.length >= MAX_PROJECT_REFS) {
        result.skipped.push(`only ${MAX_PROJECT_REFS} images fit`);
        break;
      }
      const bytes = await fsp.readFile(path.join(folder, f)).catch(() => undefined);
      const kind = bytes && sniffImage(bytes);
      if (!bytes || !kind) {
        result.skipped.push(`${f} is not a PNG or JPEG`);
        continue;
      }
      if (bytes.length > MAX_REF_BYTES) {
        result.skipped.push(`${f} is over 6 MB`);
        continue;
      }
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, name), bytes);
      index.project.push(name);
      have.add(name);
      result.added.push(name);
    }
    if (result.added.length) await writeRefIndex(store, jobId, index);
    return result;
  });
}

/** Removes one picture. Returns false when it was not in the list. */
export function removeRefImage(store: RefPaths, jobId: string, sceneId: string | undefined, name: string): Promise<boolean> {
  return serial(jobId, async () => {
    const index = await readRefIndex(store, jobId);
    const list = listOf(index, sceneId);
    const at = list.indexOf(name);
    if (at < 0 || !NAME_RE.test(name)) return false;
    list.splice(at, 1);
    if (sceneId && list.length === 0) delete index.scenes[sceneId];
    await writeRefIndex(store, jobId, index);
    await fsp.rm(path.join(dirFor(store, jobId, sceneId), name), { force: true });
    return true;
  });
}

/** Drops the pictures of scenes that are no longer in the storyboard. Returns how many scenes lost theirs. */
export function pruneSceneRefs(store: RefPaths, jobId: string, liveSceneIds: readonly string[]): Promise<number> {
  return serial(jobId, async () => {
    const index = await readRefIndex(store, jobId);
    const gone = Object.keys(index.scenes).filter((id) => !liveSceneIds.includes(id));
    if (gone.length === 0) return 0;
    for (const id of gone) {
      delete index.scenes[id];
      await fsp.rm(sceneRefsDir(store, jobId, id), { recursive: true, force: true });
    }
    await writeRefIndex(store, jobId, index);
    return gone.length;
  });
}

export interface RefFiles {
  scene: string[];
  project: string[];
}

/** Absolute paths of the pictures that exist on disk: the scene's own first, then the project's. */
export async function refFilesFor(store: RefPaths, jobId: string, sceneId: string): Promise<RefFiles> {
  const index = await readRefIndex(store, jobId);
  const keep = async (dir: string, names: string[]): Promise<string[]> => {
    const out: string[] = [];
    for (const n of names) if (await pathExists(path.join(dir, n))) out.push(path.join(dir, n));
    return out;
  };
  return { scene: await keep(sceneRefsDir(store, jobId, sceneId), index.scenes[sceneId] ?? []), project: await keep(projectRefsDir(store, jobId), index.project) };
}

/** File names of the project references, for the director's task. */
export async function projectRefNames(store: RefPaths, jobId: string): Promise<string[]> {
  return (await readRefIndex(store, jobId)).project;
}
