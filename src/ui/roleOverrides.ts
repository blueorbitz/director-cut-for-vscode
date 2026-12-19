// The setting directorsCut.model.roleOverrides (R16.6): { director, capture, sceneBuilder, voiceover, chat } -> "vendor/id".
// Pure, no `vscode` import, so the mapping is unit tested. The host reads the setting on every run.
import type { ModelRef, Role } from '../agent/modelPicker';

/** Setting keys and the crew role each one sets. */
export const ROLE_OVERRIDE_KEYS: Readonly<Record<string, Role>> = {
  director: 'director',
  capture: 'capture',
  sceneBuilder: 'scene-builder',
  voiceover: 'voiceover',
  chat: 'chat',
  critic: 'critic'
};

/** "vendor/id" -> ModelRef. The id may itself contain slashes; the vendor is everything before the first one. */
export function parseModelRef(value: string): ModelRef | undefined {
  const v = value.trim();
  const slash = v.indexOf('/');
  if (slash <= 0 || slash === v.length - 1) return undefined;
  return { vendor: v.slice(0, slash), id: v.slice(slash + 1) };
}

/**
 * Reads the raw setting value. Unknown keys and values that are not "vendor/id" are skipped and reported
 * through `warn` (the caller warns once per distinct problem). Empty values mean "no override".
 */
export function parseRoleOverrides(raw: unknown, warn: (message: string) => void = () => undefined): Partial<Record<Role, ModelRef>> {
  const out: Partial<Record<Role, ModelRef>> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const role = ROLE_OVERRIDE_KEYS[key];
    if (!role) {
      warn(`directorsCut.model.roleOverrides: unknown role "${key}". Use ${Object.keys(ROLE_OVERRIDE_KEYS).join(', ')}.`);
      continue;
    }
    if (value === undefined || value === null || value === '') continue;
    const ref = typeof value === 'string' ? parseModelRef(value) : undefined;
    if (!ref) {
      warn(`directorsCut.model.roleOverrides.${key}: "${String(value)}" is not "vendor/id" (for example copilot/gpt-4.1).`);
      continue;
    }
    out[role] = ref;
  }
  return out;
}

/** Wraps a raw-setting reader so each distinct problem is logged once, not on every run. */
export function roleOverridesReader(read: () => unknown, warn: (message: string) => void): () => Partial<Record<Role, ModelRef>> {
  const said = new Set<string>();
  return () =>
    parseRoleOverrides(read(), (m) => {
      if (said.has(m)) return;
      said.add(m);
      warn(m);
    });
}
