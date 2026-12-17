// The --vscode-* variables the UI uses, with values copied (as faithfully as memory allows) from the
// built-in VS Code themes Dark Modern, Light Modern and Dark High Contrast.
// A unit test checks that every variable styles.css reads is defined here for all three themes.
export type ThemeName = 'dark' | 'light' | 'hc';

export const THEME_LABEL: Record<ThemeName, string> = { dark: 'Dark Modern', light: 'Light Modern', hc: 'High Contrast' };

const FONT = {
  '--vscode-font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "Ubuntu", "Droid Sans", sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-font-weight': 'normal',
  '--vscode-editor-font-family': 'Consolas, "Courier New", monospace',
  '--vscode-editor-font-size': '14px'
};

const dark: Record<string, string> = {
  ...FONT,
  '--vscode-foreground': '#cccccc',
  '--vscode-disabledForeground': '#cccccc60',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-errorForeground': '#f85149',
  '--vscode-focusBorder': '#0078d4',
  '--vscode-widget-shadow': '#0000005c',
  '--vscode-textLink-foreground': '#4daafc',
  '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWarning-foreground': '#cca700',
  '--vscode-editorCursor-foreground': '#aeafad',
  '--vscode-sideBar-background': '#181818',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-button-background': '#0078d4',
  '--vscode-button-foreground': '#ffffff',
  '--vscode-button-hoverBackground': '#026ec1',
  '--vscode-button-secondaryBackground': '#313131',
  '--vscode-button-secondaryForeground': '#cccccc',
  '--vscode-button-secondaryHoverBackground': '#3c3c3c',
  '--vscode-button-border': '#ffffff12',
  '--vscode-button-separator': '#ffffff66',
  '--vscode-input-background': '#313131',
  '--vscode-input-foreground': '#cccccc',
  '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898',
  '--vscode-inputValidation-errorBackground': '#5a1d1d',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-dropdown-background': '#313131',
  '--vscode-dropdown-foreground': '#cccccc',
  '--vscode-dropdown-border': '#3c3c3c',
  '--vscode-checkbox-background': '#313131',
  '--vscode-list-hoverBackground': '#2a2d2e',
  '--vscode-list-activeSelectionBackground': '#04395e',
  '--vscode-list-activeSelectionForeground': '#ffffff',
  '--vscode-toolbar-hoverBackground': '#5a5d5e50',
  '--vscode-progressBar-background': '#0e70c0',
  '--vscode-badge-background': '#616161',
  '--vscode-badge-foreground': '#f8f8f8',
  '--vscode-testing-iconPassed': '#73c991',
  '--vscode-diffEditor-insertedLineBackground': '#9bb95533',
  '--vscode-diffEditor-removedLineBackground': '#ff000033'
};

const light: Record<string, string> = {
  ...FONT,
  '--vscode-foreground': '#3b3b3b',
  '--vscode-disabledForeground': '#61616180',
  '--vscode-descriptionForeground': '#717171',
  '--vscode-errorForeground': '#f85149',
  '--vscode-focusBorder': '#005fb8',
  '--vscode-widget-shadow': '#00000029',
  '--vscode-textLink-foreground': '#005fb8',
  '--vscode-textCodeBlock-background': '#f8f8f8',
  '--vscode-editor-background': '#ffffff',
  '--vscode-editorWidget-background': '#f8f8f8',
  '--vscode-editorWarning-foreground': '#bf8803',
  '--vscode-editorCursor-foreground': '#000000',
  '--vscode-sideBar-background': '#f8f8f8',
  '--vscode-panel-border': '#e5e5e5',
  '--vscode-button-background': '#005fb8',
  '--vscode-button-foreground': '#ffffff',
  '--vscode-button-hoverBackground': '#0258a8',
  '--vscode-button-secondaryBackground': '#e5e5e5',
  '--vscode-button-secondaryForeground': '#3b3b3b',
  '--vscode-button-secondaryHoverBackground': '#cccccc',
  '--vscode-button-border': '#0000001a',
  '--vscode-button-separator': '#ffffff66',
  '--vscode-input-background': '#ffffff',
  '--vscode-input-foreground': '#3b3b3b',
  '--vscode-input-border': '#cecece',
  '--vscode-input-placeholderForeground': '#767676',
  '--vscode-inputValidation-errorBackground': '#f2dede',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-dropdown-background': '#ffffff',
  '--vscode-dropdown-foreground': '#3b3b3b',
  '--vscode-dropdown-border': '#cecece',
  '--vscode-checkbox-background': '#f8f8f8',
  '--vscode-list-hoverBackground': '#f2f2f2',
  '--vscode-list-activeSelectionBackground': '#e8e8e8',
  '--vscode-list-activeSelectionForeground': '#000000',
  '--vscode-toolbar-hoverBackground': '#b8b8b850',
  '--vscode-progressBar-background': '#005fb8',
  '--vscode-badge-background': '#cccccc',
  '--vscode-badge-foreground': '#3b3b3b',
  '--vscode-testing-iconPassed': '#388a34',
  '--vscode-diffEditor-insertedLineBackground': '#9bb95533',
  '--vscode-diffEditor-removedLineBackground': '#ff000033'
};

const hc: Record<string, string> = {
  ...FONT,
  '--vscode-foreground': '#ffffff',
  '--vscode-disabledForeground': '#a5a5a5',
  '--vscode-descriptionForeground': '#ffffffb3',
  '--vscode-errorForeground': '#f48771',
  '--vscode-focusBorder': '#f38518',
  '--vscode-contrastBorder': '#6fc3df',
  '--vscode-contrastActiveBorder': '#f38518',
  '--vscode-widget-shadow': '#00000000',
  '--vscode-textLink-foreground': '#21a6ff',
  '--vscode-textCodeBlock-background': '#ffffff1a',
  '--vscode-editor-background': '#000000',
  '--vscode-editorWidget-background': '#0c141f',
  '--vscode-editorWarning-foreground': '#ffd37a',
  '--vscode-editorCursor-foreground': '#ffffff',
  '--vscode-sideBar-background': '#000000',
  '--vscode-panel-border': '#6fc3df',
  '--vscode-button-background': '#0e639c',
  '--vscode-button-foreground': '#ffffff',
  '--vscode-button-hoverBackground': '#1177bb',
  '--vscode-button-secondaryBackground': '#000000',
  '--vscode-button-secondaryForeground': '#ffffff',
  '--vscode-button-secondaryHoverBackground': '#ffffff1f',
  '--vscode-button-border': '#6fc3df',
  '--vscode-button-separator': '#ffffff66',
  '--vscode-input-background': '#000000',
  '--vscode-input-foreground': '#ffffff',
  '--vscode-input-border': '#6fc3df',
  '--vscode-input-placeholderForeground': '#a6a6a6',
  '--vscode-inputValidation-errorBackground': '#000000',
  '--vscode-inputValidation-errorBorder': '#f48771',
  '--vscode-dropdown-background': '#000000',
  '--vscode-dropdown-foreground': '#ffffff',
  '--vscode-dropdown-border': '#6fc3df',
  '--vscode-checkbox-background': '#000000',
  '--vscode-list-hoverBackground': '#ffffff1f',
  '--vscode-list-activeSelectionBackground': '#0f2a44',
  '--vscode-list-activeSelectionForeground': '#ffffff',
  '--vscode-toolbar-hoverBackground': '#ffffff1f',
  '--vscode-progressBar-background': '#0e70c0',
  '--vscode-badge-background': '#000000',
  '--vscode-badge-foreground': '#ffffff',
  '--vscode-testing-iconPassed': '#73c991',
  '--vscode-diffEditor-insertedLineBackground': '#33ff3333',
  '--vscode-diffEditor-removedLineBackground': '#ff333333'
};

export const THEMES: Record<ThemeName, Record<string, string>> = { dark, light, hc };
const BODY_CLASS: Record<ThemeName, string> = { dark: 'vscode-dark', light: 'vscode-light', hc: 'vscode-high-contrast' };

export function applyTheme(name: ThemeName, root: HTMLElement = document.documentElement): void {
  for (const k of Array.from(root.style)) if (k.startsWith('--vscode-')) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(THEMES[name])) root.style.setProperty(k, v);
  document.body.className = BODY_CLASS[name];
  root.dataset.theme = name;
}
