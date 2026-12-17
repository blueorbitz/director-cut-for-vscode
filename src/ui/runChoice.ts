// The Quick Pick for R3.5: the video should show the real product, but nothing says how to reach it.
import * as vscode from 'vscode';
import { validAppUrl, type RunChoice } from './briefChecks';

export async function askRunChoice(): Promise<RunChoice | undefined> {
  const pick = await vscode.window.showQuickPick(
    [
      { label: '$(link) Enter the URL of the running app', description: 'for example http://localhost:3000', value: 'url' as const },
      { label: '$(settings-gear) Add run settings to director-cut.yaml', description: 'a task, a launch configuration or a URL', value: 'edit' as const },
      { label: '$(device-desktop) Switch to staged screens', description: 'no running app needed', value: 'staged' as const }
    ],
    { title: 'You asked for the real product, but there is no way to run it', placeHolder: 'How should the crew get your app?', ignoreFocusOut: true }
  );
  if (!pick) return undefined;
  if (pick.value === 'staged') return { kind: 'staged' };
  if (pick.value === 'edit') {
    await vscode.commands.executeCommand('directorsCut.createConfig');
    return { kind: 'edit' };
  }
  const url = await vscode.window.showInputBox({
    title: 'URL of the running app',
    prompt: 'The crew records this page. Use http or https.',
    value: 'http://localhost:3000',
    ignoreFocusOut: true,
    validateInput: (v) => (validAppUrl(v) ? undefined : 'Enter a full http or https URL.')
  });
  const clean = url ? validAppUrl(url) : undefined;
  return clean ? { kind: 'url', url: clean } : undefined;
}
