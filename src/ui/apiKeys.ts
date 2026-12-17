// Cloud voice API keys in VS Code Secret Storage. Pure (no `vscode` import), so the names are unit tested
// against what src/infra reads: the OpenAI and ElevenLabs voices call SecretStore.get('openai' | 'elevenlabs').
import type { SecretStore } from '../core/ports';
import type { Redactor } from '../core/redact';

/** Secret Storage keys. They must equal the provider names infra passes to SecretStore.get. */
export const SECRET_KEYS = { openai: 'openai', elevenlabs: 'elevenlabs' } as const;
export type ApiKeyName = keyof typeof SECRET_KEYS;

export const API_KEY_CHOICES: ReadonlyArray<{ label: string; description: string; name: ApiKeyName }> = [
  { label: 'OpenAI', description: 'Text to speech', name: 'openai' },
  { label: 'ElevenLabs', description: 'Text to speech', name: 'elevenlabs' }
];

/** The part of vscode.SecretStorage this needs. */
export interface SecretStorageLike {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/** SecretStore (the port infra uses) over VS Code's Secret Storage. */
export function secretStoreFrom(secrets: SecretStorageLike): SecretStore {
  return {
    get: async (key) => secrets.get(key),
    set: async (key, value) => secrets.store(key, value),
    delete: async (key) => secrets.delete(key)
  };
}

/**
 * What the Set API Key command does after the prompts: stores the trimmed key under its name and masks it in
 * every log and file from now on. Returns false for an empty value (nothing stored).
 */
export async function saveApiKey(secrets: SecretStorageLike, redactor: Redactor, name: ApiKeyName, value: string): Promise<boolean> {
  const key = value.trim();
  if (!key) return false;
  await secrets.store(SECRET_KEYS[name], key);
  redactor.addLiterals([key]);
  return true;
}
