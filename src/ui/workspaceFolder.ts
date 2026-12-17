// Picks the workspace folder Director's Cut works in. One folder: used. Several: ask once, remember per window (R2).
import * as vscode from 'vscode';

const KEY = 'directorsCut.workspaceFolder';

export async function pickWorkspaceFolder(memento: vscode.Memento, ask = true): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) return undefined;
  if (folders.length === 1) return folders[0];
  const saved = memento.get<string>(KEY);
  const remembered = folders.find((f) => f.uri.toString() === saved);
  if (remembered) return remembered;
  if (!ask) return folders[0];
  const pick = await vscode.window.showQuickPick(
    folders.map((f) => ({ label: f.name, description: f.uri.fsPath, folder: f })),
    { title: "Which folder is Director's Cut for?", placeHolder: 'Pick the project folder. You can change it with the "Director\'s Cut: Choose Project Folder" command.' }
  );
  if (!pick) return undefined;
  await memento.update(KEY, pick.folder.uri.toString());
  return pick.folder;
}

export function forgetWorkspaceFolder(memento: vscode.Memento): Thenable<void> {
  return memento.update(KEY, undefined);
}
