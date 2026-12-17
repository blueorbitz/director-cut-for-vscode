import * as vscode from 'vscode';

let log: vscode.LogOutputChannel | undefined;

export function activate(context: vscode.ExtensionContext): void {
  log = vscode.window.createOutputChannel("Director's Cut", { log: true });
  context.subscriptions.push(log);
  context.subscriptions.push(
    vscode.commands.registerCommand('directorsCut.showLog', () => {
      log?.show(true);
    })
  );
  log.info(`Director's Cut active (VS Code ${vscode.version}).`);
}

export function deactivate(): void {
  log = undefined;
}
