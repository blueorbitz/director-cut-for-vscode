// Status bar texts. Pure (no `vscode` import), so they are unit tested.

/** The model item: an icon, plus a warning icon when no model is set. Words go in the tooltip. */
export function statusBarText(o: { source: 'picked' | 'default' | 'none'; model?: string; vendor?: string; label?: string }): { text: string; tooltip: string } {
  if (o.source === 'picked' && o.model) return { text: '$(sparkle)', tooltip: `Director's Cut model: ${o.model}${o.vendor ? ` (${o.vendor})` : ''}. Click to change.` };
  if (o.source === 'default') return { text: '$(sparkle)', tooltip: `Director's Cut model: ${o.label ?? 'default'} (default from settings). Click to pick another.` };
  return { text: '$(sparkle)$(warning)', tooltip: "Director's Cut has no model. Click to pick one, or set directorsCut.model.default." };
}

/** The job item: one icon for the state. Words go in the tooltip. */
export function jobStatusText(running: boolean, interrupted: boolean): string {
  return `$(${running ? 'sync~spin' : interrupted ? 'warning' : 'device-camera-video'})`;
}
