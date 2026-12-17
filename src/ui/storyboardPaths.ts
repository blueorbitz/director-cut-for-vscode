// Where a job's storyboard.json lives, without asking the service. No `vscode` import, so it is unit tested.
import path from 'node:path';
import { assertJobId } from '../core/paths';

/**
 * Job id of `<data>/jobs/<id>/storyboard.json`, or undefined when the file is somewhere else (for example
 * `<job>/out/storyboard.json`). It needs no running service, so a custom editor that VS Code restores while the
 * extension is still starting can still tell which job it shows (D-5).
 */
export function jobIdFromStoryboardPath(file: string): string | undefined {
  if (path.basename(file) !== 'storyboard.json') return undefined;
  const jobDir = path.dirname(file);
  if (path.basename(path.dirname(jobDir)) !== 'jobs') return undefined;
  try {
    return assertJobId(path.basename(jobDir));
  } catch {
    return undefined;
  }
}
