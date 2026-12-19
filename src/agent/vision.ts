// Whether a model can look at a picture (scene-polish R4, scene-quality R8.8). Only what the model says about itself counts:
// `capabilities.imageInput`. The name, the vendor and the family are never read, and no test picture is sent. A model that says
// nothing is "unknown" and is only marked so; the user decides. The user can also set a model to vision or no vision by hand.
import type { ChatModel } from './modelClient';

export type Vision = 'vision' | 'none' | 'unknown';

/** The key of a model in the setting directorsCut.model.visionOverride: "vendor/id". */
export const visionKey = (m: { vendor: string; id: string }): string => `${m.vendor}/${m.id}`;

export function visionOf(m: ChatModel, overrides: Readonly<Record<string, boolean>> = {}): Vision {
  const set = overrides[visionKey(m)];
  if (typeof set === 'boolean') return set ? 'vision' : 'none';
  if (m.imageInput === true) return 'vision';
  if (m.imageInput === false) return 'none';
  return 'unknown';
}

export const VISION_WORDS: Record<Vision, string> = { vision: 'Vision', none: 'No vision', unknown: 'Vision unknown' };
