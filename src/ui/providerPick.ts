// Model pickers in two steps: first the provider (the model's vendor), then a model of that provider. A long flat list of
// every model from every provider is hard to scan. With one provider the first step is skipped. Back returns to step 1.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import { groupByVendor, providerLabel, type ProviderGroup } from './providerGroups';

export interface TwoStepOptions<T extends vscode.QuickPickItem> {
  title: string;
  placeHolder: string;
  models: readonly ChatModel[];
  /** The step-2 rows for one provider's models. */
  items: (models: ChatModel[]) => T[];
  /** Extra line under a provider in step 1, for example "2 can see images". */
  providerDetail?: (models: ChatModel[]) => string | undefined;
  /** Rows shown above the providers in step 1, such as "Clear the pick". Picking one returns it. */
  extra?: T[];
  /**
   * A button on every model row. Clicking it calls this with the model, then the rows are built again, so a changed label shows
   * at once. The picker stays open.
   */
  rowButton?: { tooltip: string; icon: string; onClick: (model: ChatModel) => void | Promise<void> };
}

type ProviderItem = vscode.QuickPickItem & { group?: ProviderGroup };

/** Returns the picked row, or undefined when the user closes the picker. */
export async function pickInTwoSteps<T extends vscode.QuickPickItem>(o: TwoStepOptions<T>): Promise<T | undefined> {
  const groups = groupByVendor(o.models);
  const extra = o.extra ?? [];
  if (groups.length <= 1 && extra.length === 0) return pickModelRow(o, groups[0]?.models ?? [], false);
  for (;;) {
    const rows: Array<ProviderItem | T> = [...extra];
    if (extra.length) rows.push({ label: 'Providers', kind: vscode.QuickPickItemKind.Separator });
    for (const g of groups) {
      const detail = o.providerDetail?.(g.models);
      rows.push({ label: providerLabel(g.vendor), description: `${g.models.length} model${g.models.length === 1 ? '' : 's'}`, ...(detail ? { detail } : {}), group: g });
    }
    const first = await vscode.window.showQuickPick(rows, { title: `${o.title} (1 of 2): provider`, placeHolder: 'Pick a provider' });
    if (!first) return undefined;
    const group = (first as ProviderItem).group;
    if (!group) return first as T;
    const picked = await pickModelRow(o, group.models, true, providerLabel(group.vendor));
    if (picked === 'back') continue;
    return picked;
  }
}

function pickModelRow<T extends vscode.QuickPickItem>(o: TwoStepOptions<T>, models: ChatModel[], canGoBack: true, provider?: string): Promise<T | 'back' | undefined>;
function pickModelRow<T extends vscode.QuickPickItem>(o: TwoStepOptions<T>, models: ChatModel[], canGoBack: false): Promise<T | undefined>;
function pickModelRow<T extends vscode.QuickPickItem>(o: TwoStepOptions<T>, models: ChatModel[], canGoBack: boolean, provider?: string): Promise<T | 'back' | undefined> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<T>();
    qp.title = canGoBack ? `${o.title} (2 of 2): ${provider ?? 'model'}` : o.title;
    qp.placeholder = o.placeHolder;
    qp.matchOnDescription = true;
    const button: vscode.QuickInputButton | undefined = o.rowButton ? { iconPath: new vscode.ThemeIcon(o.rowButton.icon), tooltip: o.rowButton.tooltip } : undefined;
    const build = (): T[] => (button ? o.items(models).map((it) => (modelOf(it) ? { ...it, buttons: [button] } : it)) : o.items(models));
    qp.items = build();
    if (canGoBack) qp.buttons = [vscode.QuickInputButtons.Back];
    let done = false;
    const finish = (v: T | 'back' | undefined): void => {
      if (done) return;
      done = true;
      resolve(v);
      qp.dispose();
    };
    qp.onDidTriggerButton((b) => {
      if (b === vscode.QuickInputButtons.Back) finish('back');
    });
    qp.onDidTriggerItemButton(async (e) => {
      const m = modelOf(e.item);
      if (!m || e.button !== button) return;
      await o.rowButton?.onClick(m);
      qp.items = build();
    });
    qp.onDidAccept(() => finish(qp.selectedItems[0]));
    qp.onDidHide(() => finish(undefined));
    qp.show();
  });
}

function modelOf(item: vscode.QuickPickItem): ChatModel | undefined {
  return (item as { model?: ChatModel }).model;
}
