// The user's own label on a model: it sees images, it does not, or "what the model says". Kept in the setting
// directorsCut.model.visionOverride, so it is the same label in every picker and in settings.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import { nextVisionOverride, visionKey, visionOf } from '../core/vision';
import type { Logger } from '../core/ports';
import { parseVisionOverride } from './sceneSettings';

let logger: Logger | undefined;
/** Where label changes are written (the Output channel). Set once at start-up. */
export function setVisionLogger(log: Logger | undefined): void {
  logger = log;
}

function said(label: boolean | undefined): string {
  return label === true ? 'sees images' : label === false ? 'no vision' : 'as the model says';
}

export function readVisionOverrides(): Record<string, boolean> {
  return parseVisionOverride(vscode.workspace.getConfiguration('directorsCut').get<unknown>('model.visionOverride'));
}

/** Moves the model to its next label and saves it. */
export async function cycleVisionLabel(m: ChatModel): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('directorsCut');
  const all = readVisionOverrides();
  const key = visionKey(m);
  const next = nextVisionOverride(all[key]);
  if (next === undefined) delete all[key];
  else all[key] = next;
  await cfg.update('model.visionOverride', all, vscode.ConfigurationTarget.Global);
  logger?.info(`Model ${m.name} is now labelled: ${said(next)}.`);
}

export const VISION_BUTTON = { icon: 'eye', tooltip: 'Label this model: sees images / no vision / as the model says' } as const;

/**
 * A model that does not say whether it sees images is unknown, and the app never guesses. Ask the user once, right after
 * the pick. Yes or No is saved as the label. "Not sure" or closing the box leaves it unknown, and the eye button can set it later.
 */
export async function askVisionIfUnknown(m: ChatModel): Promise<void> {
  if (visionOf(m, readVisionOverrides()) !== 'unknown') return;
  const yes = 'Yes, it can see images';
  const no = 'No, text only';
  const skip = 'Not sure, leave it unknown';
  const pick = await vscode.window.showQuickPick([yes, no, skip], {
    title: `${m.name} does not say whether it can see images`,
    placeHolder: 'Can this model see images? A model that sees gets screenshots and stills when it builds a scene.'
  });
  if (pick !== yes && pick !== no) return;
  const cfg = vscode.workspace.getConfiguration('directorsCut');
  await cfg.update('model.visionOverride', { ...readVisionOverrides(), [visionKey(m)]: pick === yes }, vscode.ConfigurationTarget.Global);
  logger?.info(`Model ${m.name} is now labelled: ${said(pick === yes)}.`);
}
