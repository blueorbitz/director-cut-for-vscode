// The text a builder gets after a render: what is wrong, in order of how much it matters. Data, not instructions to obey blindly.
import type { Finding } from './l1';

export const MAX_REPORT_LINES = 8;

export function formatFindings(findings: readonly Finding[]): string {
  return findings
    .slice(0, MAX_REPORT_LINES)
    .map((f) => `- [${f.rule}] ${f.where}: ${f.problem} ${f.fix}`)
    .join('\n');
}

/**
 * The report returned inside the `write_scene` result.
 * `round` of `roundMax`: how many times the builder has been sent findings for this scene.
 */
export function formatReport(opts: { round: number; roundMax: number; findings: readonly Finding[]; map?: string }): string {
  const more = opts.round < opts.roundMax;
  const head = `Layout checks on the rendered frames (round ${opts.round} of ${opts.roundMax}):`;
  const tail = more ? 'Fix these and call write_scene again with the whole file, or reply done if you cannot.' : 'These are notes only. The scene is kept as it is.';
  return [head, formatFindings(opts.findings), tail, opts.map ? `\n${opts.map}` : ''].filter(Boolean).join('\n');
}
