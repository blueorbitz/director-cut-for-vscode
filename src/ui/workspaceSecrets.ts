// Literal secrets worth masking everywhere (R20): values from the workspace's .env files and the API keys stored by
// "Set API Key". No `vscode` import, so it is unit tested.
// FIXSEC adds `harvestWorkspaceSecrets` to src/core/redact.ts. Until it is merged this wraps the existing
// `harvestEnvSecrets`; switch `loadWorkspaceSecrets` to call it and keep the file listing here.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Logger, SecretStore } from '../core/ports';
import { harvestEnvSecrets } from '../core/redact';
import { SECRET_KEYS } from './apiKeys';

/** `.env`, `.env.local`, `.env.production` ... but not the committed templates (`.env.example`, `.env.sample`). */
export function isEnvFileName(name: string): boolean {
  return /^\.env(\.[A-Za-z0-9_-]+)*$/.test(name) && !/\.(example|sample|template|dist|defaults)$/i.test(name);
}

/** Values from every .env file at the workspace root. Missing or unreadable files are skipped. */
export async function loadWorkspaceSecrets(root: string): Promise<string[]> {
  let names: string[];
  try {
    names = (await fsp.readdir(root)).filter(isEnvFileName).sort();
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    try {
      out.push(...harvestEnvSecrets(await fsp.readFile(path.join(root, name), 'utf8')));
    } catch {
      continue;
    }
  }
  return out;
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
