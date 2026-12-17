// Stub. Replaced by the infra worker. Signature is the contract.
import type { DirectorCutConfig } from '../core/config';
import type { Logger, Ports, SecretStore, TaskHost } from '../core/ports';

export interface InfraOptions {
  workspaceRoot: string;
  /** Absolute folder of the installed extension (contains remotion/ and skills/). */
  extensionPath: string;
  /** Absolute runtime folder (see runtimeRootOf in core/config). */
  runtimeRoot: string;
  /** Absolute path of the sign-in session file. */
  authStatePath: string;
  config: DirectorCutConfig;
  taskHost: TaskHost;
  secrets: SecretStore;
  log: Logger;
  isTrusted: () => boolean;
}

export function createInfra(_opts: InfraOptions): Ports {
  throw new Error('createInfra is not implemented yet');
}
