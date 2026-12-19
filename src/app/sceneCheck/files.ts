// Reads what the render checks saved in a version folder (checks-<n>.txt: the findings and the text map).
import { promises as fsp } from 'node:fs';
import path from 'node:path';

/** The text of the newest checks-<n>.txt in the folder, or '' when there is none. */
export async function latestChecksText(dir: string): Promise<string> {
  const names = (await fsp.readdir(dir).catch(() => [] as string[])).filter((f) => /^checks-\d+\.txt$/.test(f));
  names.sort((a, b) => Number(/\d+/.exec(b)?.[0]) - Number(/\d+/.exec(a)?.[0]));
  return names[0] ? (await fsp.readFile(path.join(dir, names[0]), 'utf8').catch(() => '')).trim() : '';
}