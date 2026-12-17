// Picks the VS Code task named in run.task for the chosen workspace folder (A-24, D-11). Pure, so it is unit tested.

/**
 * `folderOf` returns the folder URI string a task belongs to, or '' for a workspace-wide or global task.
 * A task of the chosen folder wins, then a workspace-wide one. A task of another folder is never picked.
 * Without a chosen folder (no folder open) the first task with that name is used.
 */
export function pickTaskByLabel<T extends { name: string }>(tasks: readonly T[], label: string, chosenFolder: string | undefined, folderOf: (task: T) => string): T | undefined {
  const named = tasks.filter((t) => t.name === label);
  if (chosenFolder === undefined) return named[0];
  return named.find((t) => folderOf(t) === chosenFolder) ?? named.find((t) => folderOf(t) === '');
}
