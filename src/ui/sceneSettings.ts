// Reads the scene quality and critic settings (scene-polish R9.1). No `vscode` import: the host passes a getter for
// `workspace.getConfiguration('directorsCut').get`. Read on every use, so a change in the settings applies at once.
import { DEFAULT_SCENE_SETTINGS, type SceneSettings } from '../app/jobServiceApi';

export const MAX_CALLS_LIMIT = 20;

/** Reads the setting directorsCut.model.visionOverride: an object of "vendor/id" to boolean. Anything else in it is ignored. */
export function parseVisionOverride(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (typeof raw === 'object' && raw !== null) for (const [k, v] of Object.entries(raw)) if (typeof v === 'boolean' && /^[^/\s]+\/\S+$/.test(k)) out[k] = v;
  return out;
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

export function readSceneSettings(get: (key: string) => unknown): SceneSettings {
  const d = DEFAULT_SCENE_SETTINGS;
  const max = get('critic.maxCallsPerJob');
  return {
    layoutChecks: bool(get('scene.layoutChecks'), d.layoutChecks),
    critic: {
      enabled: bool(get('critic.enabled'), d.critic.enabled),
      autoLoop: bool(get('critic.autoLoop'), d.critic.autoLoop),
      maxCallsPerJob: typeof max === 'number' && Number.isFinite(max) ? Math.min(MAX_CALLS_LIMIT, Math.max(1, Math.floor(max))) : d.critic.maxCallsPerJob
    },
    visionOverride: parseVisionOverride(get('model.visionOverride'))
  };
}
