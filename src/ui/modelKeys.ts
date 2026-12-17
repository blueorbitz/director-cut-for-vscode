// One source of truth for "the model the user picked" (C-1).
// The status bar, the Pick Model command and the panel chat read `ui.selectedModel` (ModelState). The agent's
// ModelPicker reads `directorsCut.model.current` for every build. Both keys are written together, so a build
// runs on the model the status bar shows and never opens a Quick Pick in the middle of a run.
// Pure (no `vscode` import), so the keys are unit tested against the agent's own constant.
import type { ChatModel } from '../agent/modelClient';
import type { KeyValueStore } from '../core/ports';

/** What ModelState and the status bar show. */
export const SELECTED_MODEL_KEY = 'ui.selectedModel';
/** What ModelPicker.pick reads. Must equal REMEMBERED_MODEL_KEY in src/agent/modelPicker.ts (a unit test checks it). */
export const REMEMBERED_MODEL_KEY = 'directorsCut.model.current';

export function loadSelectedModel(store: KeyValueStore): ChatModel | undefined {
  return store.get<ChatModel>(SELECTED_MODEL_KEY);
}

/** Writes the picked model under both keys. The agent's key holds only `{ id, vendor }`, as its picker expects. */
export async function saveSelectedModel(store: KeyValueStore, model: ChatModel): Promise<void> {
  await store.set(SELECTED_MODEL_KEY, model);
  await store.set(REMEMBERED_MODEL_KEY, { id: model.id, vendor: model.vendor });
}

/**
 * At start-up: when the user picked a model before this fix, or the two keys drifted apart, the status bar's model wins
 * because it is the one the user sees. Returns true when the agent's key had to be written.
 */
export async function syncRememberedModel(store: KeyValueStore): Promise<boolean> {
  const shown = loadSelectedModel(store);
  if (!shown) return false;
  const kept = store.get<{ id?: unknown; vendor?: unknown }>(REMEMBERED_MODEL_KEY);
  if (kept?.id === shown.id && kept?.vendor === shown.vendor) return false;
  await store.set(REMEMBERED_MODEL_KEY, { id: shown.id, vendor: shown.vendor });
  return true;
}
