// Jobs tree view. Refreshes only on JobServiceApi events (R21.3): no timers, no polling.
import * as vscode from 'vscode';
import type { JobServiceApi, JobSummary } from '../app/jobServiceApi';
import { childrenOf, type TreeNode } from './jobsTreeModel';
import { affectsJobList, Debounced, REFRESH_DEBOUNCE_MS } from './refreshModel';

export class JobsTree implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private data: { jobs: JobSummary[]; invalid: Array<{ id: string; error: string }> } = { jobs: [], invalid: [] };
  private readonly off: () => void;
  private readonly later = new Debounced(() => this.refresh(), REFRESH_DEBOUNCE_MS);
  view: vscode.TreeView<TreeNode> | undefined;

  constructor(private readonly api: JobServiceApi) {
    this.off = api.onDidChange((e) => {
      if (affectsJobList(e.kind)) this.later.call();
    });
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  /** The job id of the selected node, when there is one. */
  get selectedJobId(): string | undefined {
    return this.view?.selection[0]?.jobId || undefined;
  }

  get jobs(): readonly JobSummary[] {
    return this.data.jobs;
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    const item = new vscode.TreeItem(node.label, node.collapsible === 'none' ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed);
    item.id = node.id;
    item.description = node.description;
    item.tooltip = node.tooltip;
    item.iconPath = new vscode.ThemeIcon(node.icon);
    item.contextValue = node.contextValue;
    item.accessibilityInformation = { label: `${node.label}${node.description ? `, ${node.description}` : ''}` };
    if (node.command) item.command = { command: node.command.id, title: node.label, arguments: node.command.args };
    return item;
  }

  async getChildren(element?: TreeNode): Promise<TreeNode[]> {
    if (!element) {
      try {
        this.data = await this.api.listJobs();
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not list jobs: ${err instanceof Error ? err.message : String(err)}`);
        this.data = { jobs: [], invalid: [] };
      }
      void vscode.commands.executeCommand('setContext', 'directorsCut.hasJobs', this.data.jobs.length + this.data.invalid.length > 0);
    }
    return childrenOf(this.data, element);
  }

  getParent(node: TreeNode): TreeNode | undefined {
    if (node.kind === 'job') return undefined;
    return childrenOf(this.data).find((n) => n.jobId === node.jobId);
  }

  dispose(): void {
    this.off();
    this.later.dispose();
    this.emitter.dispose();
  }
}
