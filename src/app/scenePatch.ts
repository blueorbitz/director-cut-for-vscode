// write_scene `patches`: small exact edits to the last saved scene, so a fix after findings does not resend the file.

export interface ScenePatch {
  file: 'scene.html' | 'scene.js';
  find: string;
  replace: string;
}

export const MAX_PATCHES = 20;

/** Thrown for a patch that cannot be applied. The message goes to the model. */
export class PatchError extends Error {}

function count(text: string, find: string): number {
  let n = 0;
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + find.length)) n += 1;
  return n;
}

/**
 * Applies the patches in order to the saved files. Each `find` must match exactly once in its file, at the moment it is
 * applied. Nothing is returned partly done: any failure throws and the caller keeps the saved scene as it was.
 */
export function applyPatches(files: { html: string; js: string | undefined }, patches: ReadonlyArray<{ file: string; find: string; replace: string }>): { html: string; js: string | undefined } {
  if (patches.length === 0) throw new PatchError('patches: is empty');
  if (patches.length > MAX_PATCHES) throw new PatchError(`patches: at most ${MAX_PATCHES} patches. Send the whole scene instead.`);
  let html = files.html;
  let js = files.js;
  patches.forEach((p, i) => {
    const at = `patches[${i}]`;
    if (p.file !== 'scene.html' && p.file !== 'scene.js') throw new PatchError(`${at}.file: must be scene.html or scene.js`);
    if (!p.find) throw new PatchError(`${at}.find: is empty`);
    const text = p.file === 'scene.html' ? html : js;
    if (text === undefined) throw new PatchError(`${at}: the saved scene has no scene.js. Send the whole scene.`);
    const n = count(text, p.find);
    if (n === 0) throw new PatchError(`${at}: \`find\` text was not found in ${p.file}. It must match the saved file exactly, including spaces. Send the whole scene if unsure.`);
    if (n > 1) throw new PatchError(`${at}: \`find\` text matches ${n} places in ${p.file}. Make it longer so it matches once.`);
    const out = text.replace(p.find, () => p.replace);
    if (p.file === 'scene.html') html = out;
    else js = out;
  });
  return { html, js };
}
