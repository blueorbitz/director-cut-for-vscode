import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { redact } from '../../core/redact';
import { PortError, type SecretStore, type VoicePort, type VoiceRequest, type VoiceResult } from '../../core/ports';
import type { ProcessRunner } from '../processRunner';
import { estimateDuration, measureWav, pcmToWav, wavDuration } from './wav';

export interface VoiceProvider {
  synthesize(req: VoiceRequest): Promise<VoiceResult>;
}

async function writeOut(file: string, data: Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  await fsp.writeFile(part, data);
  await fsp.rename(part, file);
}

function aborted(): PortError {
  return new PortError('ABORTED', 'aborted');
}

// ------------------------------------------------------------------ none

/** No voice: captions only. Duration comes from the word count. */
export class NoVoice implements VoiceProvider {
  synthesize(req: VoiceRequest): Promise<VoiceResult> {
    if (req.signal.aborted) return Promise.reject(aborted());
    return Promise.resolve({ durationSeconds: estimateDuration(req.text) });
  }
}

// ------------------------------------------------------------------ piper

export interface PiperOptions {
  runner: ProcessRunner;
  /** Piper executable. */
  binary: () => string | undefined;
  /** Arguments before Piper's own (tests run a node script). */
  binaryArgs?: string[];
  /** Voice model file for a voice name or the configured model. */
  modelFile: (voice?: string) => string;
}

export class PiperProvider implements VoiceProvider {
  constructor(private readonly o: PiperOptions) {}

  async synthesize(req: VoiceRequest): Promise<VoiceResult> {
    if (req.signal.aborted) throw aborted();
    const binary = this.o.binary();
    if (!binary) throw new PortError('VOICE_NOT_INSTALLED', 'Piper is not installed. Run the setup check and press Install for the voice.');
    const model = this.o.modelFile(req.voice);
    try {
      await fsp.access(model);
    } catch {
      throw new PortError('VOICE_NOT_INSTALLED', `Piper voice file not found: ${model}`);
    }
    await fsp.mkdir(path.dirname(req.outWav), { recursive: true });
    const res = await this.o.runner.run({
      cmd: binary,
      args: [...(this.o.binaryArgs ?? []), '--model', model, '--output_file', req.outWav],
      cwd: path.dirname(binary),
      stdinText: req.text.replace(/\s+/g, ' ').trim() + '\n',
      signal: req.signal,
      label: 'piper'
    });
    if (res.aborted) throw aborted();
    if (res.code !== 0) throw new PortError('VOICE_FAILED', `Piper failed (exit ${String(res.code)}): ${res.stderrTail.slice(-300)}`);
    return { wavPath: req.outWav, durationSeconds: await measureWav(req.outWav) };
  }
}

// ------------------------------------------------------------------ cloud

type Fetch = typeof fetch;

/** A stalled cloud request ends after this long. The run's own signal still cancels it sooner. */
export const CLOUD_TIMEOUT_MS = 60_000;

async function post(fetchFn: Fetch, url: string, init: RequestInit, key: string, what: string, timeoutMs = CLOUD_TIMEOUT_MS): Promise<Buffer> {
  let res: Response;
  const timeout = AbortSignal.timeout(timeoutMs);
  const userSignal = init.signal ?? undefined;
  const signal = userSignal ? AbortSignal.any([userSignal, timeout]) : timeout;
  const timedOut = (): boolean => timeout.aborted && !userSignal?.aborted;
  try {
    res = await fetchFn(url, { ...init, signal, method: 'POST' });
  } catch (err) {
    if (timedOut()) throw new PortError('VOICE_FAILED', `${what} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`);
    if (init.signal?.aborted) throw aborted();
    // Never include the key: only the error type and a redacted message.
    throw new PortError('VOICE_FAILED', `${what} request failed: ${redact(err instanceof Error ? err.message : String(err), [key])}`);
  }
  if (!res.ok) {
    const body = redact((await res.text().catch(() => '')).slice(0, 300), [key]);
    const code = res.status === 401 || res.status === 403 ? 'VOICE_AUTH' : 'VOICE_FAILED';
    throw new PortError(code, `${what} returned HTTP ${res.status}${body ? `: ${body}` : ''}`);
  }
  try {
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (timedOut()) throw new PortError('VOICE_FAILED', `${what} stopped sending audio within ${Math.round(timeoutMs / 1000)} seconds.`);
    if (init.signal?.aborted) throw aborted();
    throw new PortError('VOICE_FAILED', `${what} response could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export interface OpenAiOptions {
  secrets: SecretStore;
  fetch?: Fetch;
  voice: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export class OpenAiTts implements VoiceProvider {
  constructor(private readonly o: OpenAiOptions) {}

  async synthesize(req: VoiceRequest): Promise<VoiceResult> {
    if (req.signal.aborted) throw aborted();
    const key = await this.o.secrets.get('openai');
    if (!key) throw new PortError('VOICE_KEY_MISSING', 'No OpenAI API key is stored. Add one to use the OpenAI voice.');
    const wav = await post(
      this.o.fetch ?? fetch,
      `${this.o.baseUrl ?? 'https://api.openai.com'}/v1/audio/speech`,
      {
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.o.model, voice: req.voice || this.o.voice, input: req.text, response_format: 'wav' }),
        signal: req.signal
      },
      key,
      'OpenAI voice',
      this.o.timeoutMs
    );
    const durationSeconds = wavDuration(wav);
    await writeOut(req.outWav, wav);
    return { wavPath: req.outWav, durationSeconds };
  }
}

export interface ElevenLabsOptions {
  secrets: SecretStore;
  fetch?: Fetch;
  voiceId: string;
  baseUrl?: string;
  timeoutMs?: number;
}

const ELEVEN_RATE = 22050;

export class ElevenLabsTts implements VoiceProvider {
  constructor(private readonly o: ElevenLabsOptions) {}

  async synthesize(req: VoiceRequest): Promise<VoiceResult> {
    if (req.signal.aborted) throw aborted();
    const key = await this.o.secrets.get('elevenlabs');
    if (!key) throw new PortError('VOICE_KEY_MISSING', 'No ElevenLabs API key is stored. Add one to use the ElevenLabs voice.');
    const voiceId = req.voice || this.o.voiceId;
    if (!voiceId) throw new PortError('VOICE_FAILED', 'Set voice.elevenlabs.voiceId in director-cut.yaml.');
    const pcm = await post(
      this.o.fetch ?? fetch,
      `${this.o.baseUrl ?? 'https://api.elevenlabs.io'}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=pcm_${ELEVEN_RATE}`,
      {
        headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'application/octet-stream' },
        body: JSON.stringify({ text: req.text, model_id: 'eleven_multilingual_v2' }),
        signal: req.signal
      },
      key,
      'ElevenLabs voice',
      this.o.timeoutMs
    );
    if (pcm.length === 0) throw new PortError('VOICE_FAILED', 'ElevenLabs returned no audio.');
    const wav = pcmToWav(pcm, ELEVEN_RATE);
    await writeOut(req.outWav, wav);
    return { wavPath: req.outWav, durationSeconds: wavDuration(wav) };
  }
}

// ------------------------------------------------------------------ router

export class VoiceRouter implements VoicePort {
  constructor(private readonly providers: Record<VoiceRequest['provider'], VoiceProvider>) {}

  synthesize(req: VoiceRequest): Promise<VoiceResult> {
    return this.providers[req.provider].synthesize(req);
  }
}
