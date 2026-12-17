// Workspace Trust wording, shared by the UI prompt and the service guard. No `vscode` import, so it is unit tested.

export const TRUST_FEATURES = {
  run: 'Running your app and recording it',
  install: 'Installing the runtime',
  build: 'Building scenes and rendering',
  signIn: 'Signing in to a site',
  model: 'Asking the crew (model calls)'
} as const;

/** The one message shown when a feature is off in an untrusted workspace (R18.7). */
export function untrustedText(feature: string): string {
  return `${feature} is off because this workspace is not trusted. Director's Cut runs your project's tasks and tools, so it needs trust. You can still browse existing jobs.`;
}
