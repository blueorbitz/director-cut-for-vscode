// Chooses the model for a run (design 7.1). Never branches on vendor or id: those are only
// used to recognise a remembered or configured choice.
import { ModelError } from './modelClient';
import type { ChatModel, ModelClient } from './modelClient';
import type { KeyValueStore, Logger } from '../core/ports';

export const ROLES = ['director', 'capture', 'voiceover', 'scene-builder', 'chat', 'critic'] as const;
export type Role = (typeof ROLES)[number];

export interface ModelRef {
  id: string;
  vendor: string;
}

export const REMEMBERED_MODEL_KEY = 'directorsCut.model.current';
/** The key the Pick Model command, the status bar and the panel chat use (ModelState). It wins over the older key (C-1). */
export const SELECTED_MODEL_KEY = 'ui.selectedModel';

export interface ModelPickerDeps {
  client: ModelClient;
  storage: KeyValueStore;
  /** Quick Pick shown when nothing is remembered. Returns undefined when the user dismisses it. */
  pickUi: (models: ChatModel[]) => Promise<ChatModel | undefined>;
  log: Logger;
  /** Per-role overrides from settings. Read on every call so a settings change applies at once. */
  roleOverrides?: () => Partial<Record<Role, ModelRef>>;
  /** The default model from settings. Used when the user has not picked one, so no Quick Pick opens in the middle of a run. */
  defaultModel?: () => ModelRef | undefined;
}

function same(m: ChatModel, ref: ModelRef): boolean {
  return m.id === ref.id && m.vendor === ref.vendor;
}

function isRef(v: unknown): v is ModelRef {
  return typeof v === 'object' && v !== null && typeof (v as ModelRef).id === 'string' && typeof (v as ModelRef).vendor === 'string';
}

export class ModelPicker {
  private readonly warned = new Set<string>();

  constructor(private readonly deps: ModelPickerDeps) {}

  /**
   * `requestModel` is the model the user picked in the chat UI (for `@director`, `request.model`).
   * It is remembered. Without it the remembered model is used, then the Quick Pick.
   * `role` applies that role's override from settings when it is still listed.
   */
  async pick(opts: { requestModel?: ChatModel; role?: Role } = {}): Promise<ChatModel> {
    const models = await this.deps.client.list();
    const base = await this.base(models, opts.requestModel);
    const chosen = this.override(models, opts.role) ?? base;
    // The critic only reads and answers: it uses no tools, so a model without tool calling is fine for it.
    if (!chosen.toolCalling && opts.role !== 'critic') {
      throw new ModelError('noTools', `${chosen.name} cannot call tools, which Director's Cut needs. Pick another model.`);
    }
    return chosen;
  }

  /** The model shown in the status bar, without asking the user anything. */
  /** The remembered model in a list the caller already has (no new model listing). */
  rememberedIn(models: readonly ChatModel[]): ChatModel | undefined {
    const ref = this.rememberedRef() ?? this.deps.defaultModel?.();
    return ref ? models.find((m) => same(m, ref)) : undefined;
  }

  async currentIfKnown(): Promise<ChatModel | undefined> {
    const ref = this.rememberedRef();
    if (!ref) return undefined;
    return (await this.deps.client.list()).find((m) => same(m, ref));
  }

  /** Lets the user change the remembered model. */
  async choose(): Promise<ChatModel | undefined> {
    const models = await this.deps.client.list();
    if (models.length === 0) throw new ModelError('noModel', 'No language models are available. Sign in to Copilot or install a model provider.');
    const picked = await this.deps.pickUi(models);
    if (picked) await this.remember(picked);
    return picked;
  }

  private async base(models: ChatModel[], requestModel?: ChatModel): Promise<ChatModel> {
    if (requestModel) {
      await this.remember(requestModel);
      return requestModel;
    }
    if (models.length === 0) throw new ModelError('noModel', 'No language models are available. Sign in to Copilot or install a model provider.');
    const ref = this.rememberedRef();
    if (ref) {
      const found = models.find((m) => same(m, ref));
      if (found) return found;
    }
    const def = this.deps.defaultModel?.();
    if (def) {
      const found = models.find((m) => same(m, def));
      if (found) return found;
      if (!this.warned.has('default')) {
        this.warned.add('default');
        this.deps.log.warn(`The default model (${def.vendor}/${def.id}) is not available. Asking you to pick one.`);
      }
    }
    const picked = await this.deps.pickUi(models);
    if (!picked) throw new ModelError('noModel', 'No model was picked. Pick a model to continue.');
    await this.remember(picked);
    return picked;
  }

  private override(models: ChatModel[], role?: Role): ChatModel | undefined {
    if (!role) return undefined;
    const ref = this.deps.roleOverrides?.()[role];
    if (!ref) return undefined;
    const found = models.find((m) => same(m, ref));
    if (!found && !this.warned.has(role)) {
      this.warned.add(role);
      this.deps.log.warn(`Model override for role ${role} (${ref.vendor}/${ref.id}) is not available. Using the current model.`);
    }
    return found;
  }

  /** The model the user picked last: the Pick Model / status bar choice first, then what @director remembered. */
  private rememberedRef(): ModelRef | undefined {
    const selected = this.deps.storage.get<unknown>(SELECTED_MODEL_KEY);
    if (isRef(selected)) return selected;
    const remembered = this.deps.storage.get<unknown>(REMEMBERED_MODEL_KEY);
    return isRef(remembered) ? remembered : undefined;
  }

  /** Writes both keys, so the two places that pick a model can never disagree. */
  private async remember(m: ChatModel): Promise<void> {
    await this.deps.storage.set(REMEMBERED_MODEL_KEY, { id: m.id, vendor: m.vendor } satisfies ModelRef);
    await this.deps.storage.set(SELECTED_MODEL_KEY, m);
  }
}
