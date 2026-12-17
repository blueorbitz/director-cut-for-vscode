// The decision behind the Red Hat YAML suggestion (A-21). Pure, so it is unit tested.
export const YAML_EXTENSION_ID = 'redhat.vscode-yaml';

export function shouldSuggestYaml(state: { installed: boolean; dismissed: boolean }): boolean {
  return !state.installed && !state.dismissed;
}
