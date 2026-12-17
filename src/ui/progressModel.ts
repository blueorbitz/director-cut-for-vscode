// Turns the absolute percentages of JobEvent progress into the increments vscode.Progress.report wants.
/** How an output file of a job opens: text in the editor, the video in the system player, anything else not at all (D-18). */
export function outputOpenMode(name: string): 'editor' | 'external' | 'none' {
  const ext = /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext === 'srt' || ext === 'vtt') return 'editor';
  if (ext === 'mp4') return 'external';
  return 'none';
}

export class ProgressIncrements {
  private last = 0;

  /** The increment to report for a new absolute percent, or undefined when it adds nothing (no figure, or no gain). */
  next(percent: number | undefined): number | undefined {
    if (percent === undefined || !Number.isFinite(percent)) return undefined;
    const p = Math.min(100, Math.max(0, percent));
    if (p <= this.last) return undefined;
    const inc = p - this.last;
    this.last = p;
    return inc;
  }
}
