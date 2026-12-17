// Custom elements from @vscode-elements/elements that the app renders as plain tags.
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

type El = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  secondary?: boolean;
  disabled?: boolean;
  icon?: string;
};

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'vscode-button': El;
      'vscode-badge': El;
    }
  }
}
