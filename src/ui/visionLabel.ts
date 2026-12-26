// The user's own label on a model: it sees images, it does not, or "what the model says". Kept in the setting
// directorsCut.model.visionOverride, so it is the same label in every picker and in settings.
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import { nextVisionOverride, visionKey } from '../core/vision';
import { parseVisionOverride } from './sceneSettings';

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
}

export const VISION_BUTTON = { icon: 'eye', tooltip: 'Label this model: sees images / no vision / as the model says' } as const;
