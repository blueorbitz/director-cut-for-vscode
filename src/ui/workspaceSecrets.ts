// Literal secrets worth masking everywhere (R20): values from the workspace's .env files (core harvestWorkspaceSecrets)
// and the API keys stored by "Set API Key". No `vscode` import, so it is unit tested.
import type { Logger, SecretStore } from '../core/ports';
import type { Redactor } from '../core/redact';
import { harvestWorkspaceSecrets } from '../core/workspaceSecrets';
import { SECRET_KEYS } from './apiKeys';

export { isEnvFileName } from '../core/workspaceSecrets';

/** Values from every .env-style file in the workspace (depth limited). Missing or unreadable files are skipped. */
export function loadWorkspaceSecrets(root: string, skipDirs?: Iterable<string>): Promise<string[]> {
  return harvestWorkspaceSecrets(root, skipDirs ? { skipDirs } : {});
}

/** The OpenAI and ElevenLabs keys saved with "Set API Key", so they are masked after a reload too (A-11). */
export async function loadStoredApiKeys(secrets: SecretStore, log?: Logger): Promise<string[]> {
  const out: string[] = [];
  for (const name of Object.values(SECRET_KEYS)) {
    try {
      const value = (await secrets.get(name))?.trim();
      if (value) out.push(value);
    } catch (err) {
      log?.warn(`Could not read the stored ${name} key: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

/**
 * Masks the .env values and, in a trusted workspace, the stored API keys. Run at activation and again whenever a
 * .env file or a stored key changes. Returns the values (also handed to the job service).
 */
export async function refreshSecrets(opts: { root: string; redactor: Redactor; secrets: SecretStore; trusted: boolean; log?: Logger; skipDirs?: Iterable<string> }): Promise<string[]> {
  const values = [...(await loadWorkspaceSecrets(opts.root, opts.skipDirs)), ...(opts.trusted ? await loadStoredApiKeys(opts.secrets, opts.log) : [])];
  opts.redactor.addLiterals(values);
  return values;
}
