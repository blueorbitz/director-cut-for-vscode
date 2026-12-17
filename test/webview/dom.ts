// jsdom helpers: mount the real App with a fake vscode api and drive it like a user.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { HostToView, ViewToHost } from '../../src/shared/protocol';
import { App } from '../../webview/src/app';
import type { AppProps } from '../../webview/src/app';
import type { VsApi } from '../../webview/src/model';

export class FakeApi implements VsApi {
  readonly sent: ViewToHost[] = [];
  state: unknown = undefined;
  postMessage(m: ViewToHost): void {
    this.sent.push(JSON.parse(JSON.stringify(m)) as ViewToHost);
  }
  getState(): unknown {
    return this.state;
  }
  setState(s: unknown): void {
    this.state = JSON.parse(JSON.stringify(s));
  }
  clear(): void {
    this.sent.length = 0;
  }
  last(): ViewToHost | undefined {
    return this.sent[this.sent.length - 1];
  }
}

const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

export class Mounted {
  constructor(
    readonly api: FakeApi,
    readonly container: HTMLElement,
    private readonly root: Root
  ) {}

  /** Finds a button by accessible name (aria-label) or by its visible text. */
  button(name: string): HTMLElement {
    const all = Array.from(this.container.querySelectorAll<HTMLElement>('vscode-button, button, [role="tab"]'));
    const hit = all.find((b) => b.getAttribute('aria-label') === name) ?? all.find((b) => text(b) === name);
    if (!hit) throw new Error(`No button named "${name}". Buttons: ${all.map((b) => b.getAttribute('aria-label') ?? text(b)).join(' | ')}`);
    return hit;
  }

  hasButton(name: string): boolean {
    try {
      this.button(name);
      return true;
    } catch {
      return false;
    }
  }

  async click(name: string): Promise<void> {
    const b = this.button(name);
    await act(async () => {
      b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  }

  async clickSel(selector: string): Promise<void> {
    const el = this.container.querySelector(selector);
    if (!el) throw new Error('No element for ' + selector);
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  }

  /** Finds an input, textarea or select by aria-label or by its <label>. */
  field(name: string): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
    const direct = this.container.querySelector<HTMLInputElement>(`[aria-label="${name}"]`);
    if (direct) return direct;
    const label = Array.from(this.container.querySelectorAll('label')).find((l) => text(l).startsWith(name));
    const id = label?.getAttribute('for');
    const el = id ? (this.container.ownerDocument.getElementById(id) as HTMLInputElement | null) : (label?.querySelector<HTMLInputElement>('input, select, textarea') ?? null);
    if (!el) throw new Error(`No field named "${name}"`);
    return el;
  }

  async type(name: string, value: string): Promise<void> {
    const el = this.field(name);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    await act(async () => {
      setter?.call(el, value);
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  }

  async check(name: string, on: boolean): Promise<void> {
    const el = this.field(name) as HTMLInputElement;
    if (el.checked === on) return;
    await act(async () => {
      el.click();
    });
  }

  async key(name: string, key: string, init: KeyboardEventInit = {}): Promise<void> {
    const el = this.field(name);
    await act(async () => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    });
  }

  async host(message: HostToView): Promise<void> {
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  }

  get html(): string {
    return this.container.innerHTML;
  }

  async unmount(): Promise<void> {
    await act(async () => this.root.unmount());
    this.container.remove();
  }
}

export async function mountApp(props: Omit<AppProps, 'api'> & { api?: FakeApi }): Promise<Mounted> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const api = props.api ?? new FakeApi();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(App, { ...props, api }));
  });
  return new Mounted(api, container, root);
}
