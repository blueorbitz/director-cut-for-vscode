import type { DirectorCutConfig } from '../core/config';
import type { Logger, Ports, SecretStore, TaskHost } from '../core/ports';
import { AppRunner } from './appRunner';
import { AuthSession } from './authSession';
import { Capture } from './capture';
import { ProcessRunner } from './processRunner';
import { Render } from './render';
import { RuntimeInstaller } from './runtimeInstaller';
import { piperBinary, piperModelFile, findOnPath } from './runtimePaths';
import { SceneTools } from './sceneTools';
import { Semaphore } from './semaphore';
import { SetupService } from './setupCheck';
import { ElevenLabsTts, NoVoice, OpenAiTts, PiperProvider, VoiceRouter } from './voice/providers';
import { existsSync } from 'node:fs';

export interface InfraOptions {
  workspaceRoot: string;
  /** Absolute folder of the installed extension (contains runtime/ and skills/). */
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
  /** Called before the first write into the data or runtime folder, so the project gets no .director-cut folder until the user starts something. */
  prepareData?: () => Promise<void>;
  /** Node binary for the runtime scripts. Default: DIRECTOR_CUT_NODE, process.execPath when it is node, else PATH. */
  nodePath?: string;
  /** From the setting directorsCut.ffmpegPath. */
  ffmpegPath?: string;
  /** From the setting directorsCut.ffprobePath. */
  ffprobePath?: string;
  /** From the setting directorsCut.voice.piperPath. */
  piperPath?: string;
}

export function createInfra(opts: InfraOptions): Ports {
  const runner = new ProcessRunner(opts.log);
  const renderLock = new Semaphore(1);
  const browserLock = new Semaphore(1);
  const base = {
    runtimeRoot: opts.runtimeRoot,
    runner,
    isTrusted: opts.isTrusted,
    ...(opts.nodePath ? { nodePath: opts.nodePath } : {}),
    ...(opts.ffmpegPath ? { ffmpegPath: opts.ffmpegPath } : {}),
    ...(opts.ffprobePath ? { ffprobePath: opts.ffprobePath } : {})
  };

  const installer = new RuntimeInstaller({
    workspaceRoot: opts.workspaceRoot,
    extensionPath: opts.extensionPath,
    runtimeRoot: opts.runtimeRoot,
    isTrusted: opts.isTrusted,
    runner,
    log: opts.log,
    ...(opts.prepareData ? { beforeWrite: opts.prepareData } : {}),
    ...(opts.nodePath ? { nodePath: opts.nodePath } : {})
  });

  const piperBin = (): string | undefined => {
    if (opts.piperPath && existsSync(opts.piperPath)) return opts.piperPath;
    const local = piperBinary(opts.runtimeRoot);
    return existsSync(local) ? local : findOnPath('piper');
  };
  const { voice } = opts.config;
  const voices = new VoiceRouter({
    none: new NoVoice(),
    piper: new PiperProvider({
      runner,
      binary: piperBin,
      modelFile: (name) => piperModelFile(opts.runtimeRoot, opts.workspaceRoot, name || voice.piper.model)
    }),
    openai: new OpenAiTts({ secrets: opts.secrets, voice: voice.openai.voice, model: voice.openai.model }),
    elevenlabs: new ElevenLabsTts({ secrets: opts.secrets, voiceId: voice.elevenlabs.voiceId })
  });

  return {
    capture: new Capture({ ...base, browserLock }),
    auth: new AuthSession(base),
    voice: voices,
    scene: new SceneTools({ ...base, renderLock }),
    render: new Render({ ...base, renderLock }),
    appRunner: new AppRunner({ taskHost: opts.taskHost, isTrusted: opts.isTrusted, log: opts.log }),
    setup: new SetupService({
      workspaceRoot: opts.workspaceRoot,
      extensionPath: opts.extensionPath,
      runtimeRoot: opts.runtimeRoot,
      config: opts.config,
      secrets: opts.secrets,
      isTrusted: opts.isTrusted,
      runner,
      installer,
      log: opts.log,
      ...(opts.nodePath ? { nodePath: opts.nodePath } : {}),
      ...(opts.ffmpegPath ? { ffmpegPath: opts.ffmpegPath } : {}),
      ...(opts.ffprobePath ? { ffprobePath: opts.ffprobePath } : {}),
      ...(opts.piperPath ? { piperPath: opts.piperPath } : {})
    })
  };
}
