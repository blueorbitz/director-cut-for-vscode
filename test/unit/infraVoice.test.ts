import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PortError, SecretStore } from '../../src/core/ports';
import { ProcessRunner } from '../../src/infra/processRunner';
import { ElevenLabsTts, NoVoice, OpenAiTts, PiperProvider, VoiceRouter } from '../../src/infra/voice/providers';
import { estimateDuration, pcmToWav, wavDuration } from '../../src/infra/voice/wav';
import { makeTempDir } from '../helpers/tmp';

const sig = (): AbortSignal => new AbortController().signal;
const fx = (n: string): string => path.resolve(__dirname, '../fixtures/infra', n);

function secrets(init: Record<string, string> = {}): SecretStore {
  const m = new Map(Object.entries(init));
  return { get: (k) => Promise.resolve(m.get(k)), set: (k, v) => Promise.resolve(void m.set(k, v)), delete: (k) => Promise.resolve(void m.delete(k)) };
}

const silentWav = (seconds: number): Buffer => pcmToWav(Buffer.alloc(Math.round(seconds * 16000) * 2), 16000);

describe('wav helpers', () => {
  it('estimates 2.5 words per second', () => {
    expect(estimateDuration('one two three four five')).toBe(2);
    expect(estimateDuration('')).toBe(0);
    expect(estimateDuration('  a\nb  ')).toBe(0.8);
  });
  it('measures duration from the header, also with a streaming data size', () => {
    const wav = silentWav(2);
    expect(wavDuration(wav)).toBe(2);
    const streaming = Buffer.from(wav);
    streaming.writeUInt32LE(0xffffffff, 40);
    expect(wavDuration(streaming)).toBe(2);
  });
  it('rejects data that is not a wav', () => {
    expect(() => wavDuration(Buffer.from('hello world, not a wave file'))).toThrow(/WAV/);
  });
});

describe('NoVoice', () => {
  it('estimates duration and writes nothing', async () => {
    const r = await new NoVoice().synthesize({ text: 'one two three four five', outWav: 'x.wav', provider: 'none', signal: sig() });
    expect(r).toEqual({ durationSeconds: 2 });
  });
});

describe('PiperProvider', () => {
  const dir = (): { model: string; out: string } => {
    const d = makeTempDir('dc-voice-');
    const model = path.join(d, 'v.onnx');
    writeFileSync(model, 'm');
    return { model, out: path.join(d, 'sub', 'a.wav') };
  };
  const make = (model: string, binary: string | null = process.execPath) =>
    new PiperProvider({ runner: new ProcessRunner(), binary: () => binary ?? undefined, binaryArgs: [fx('fake-piper.cjs')], modelFile: () => model });

  it('writes the wav and measures it', async () => {
    const { model, out } = dir();
    const r = await make(model).synthesize({ text: 'one two three four', outWav: out, provider: 'piper', signal: sig() });
    expect(r.wavPath).toBe(out);
    expect(r.durationSeconds).toBe(2);
    expect(existsSync(out)).toBe(true);
  });
  it('explains a missing binary or model', async () => {
    const { model, out } = dir();
    await expect(make(model, null).synthesize({ text: 'a', outWav: out, provider: 'piper', signal: sig() })).rejects.toMatchObject({ code: 'VOICE_NOT_INSTALLED' });
    await expect(make(model + 'x').synthesize({ text: 'a', outWav: out, provider: 'piper', signal: sig() })).rejects.toMatchObject({ code: 'VOICE_NOT_INSTALLED' });
  });
  it('reports a failing engine with its stderr', async () => {
    const { model, out } = dir();
    process.env.FAKE_PIPER_FAIL = '1';
    try {
      await expect(make(model).synthesize({ text: 'a', outWav: out, provider: 'piper', signal: sig() })).rejects.toThrow(/model exploded/);
    } finally {
      delete process.env.FAKE_PIPER_FAIL;
    }
  });
  it('stops when aborted', async () => {
    const { model, out } = dir();
    const ac = new AbortController();
    ac.abort();
    await expect(make(model).synthesize({ text: 'a', outWav: out, provider: 'piper', signal: ac.signal })).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('cloud voices', () => {
  const KEY = 'sk-test-0123456789abcdefghij';

  it('OpenAI posts the key and text and stores the wav', async () => {
    const out = path.join(makeTempDir('dc-voice-'), 'o.wav');
    let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
    const fetchFn = ((url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) as Record<string, unknown> };
      return Promise.resolve(new Response(new Uint8Array(silentWav(1.5)), { status: 200 }));
    }) as unknown as typeof fetch;
    const tts = new OpenAiTts({ secrets: secrets({ openai: KEY }), fetch: fetchFn, voice: 'alloy', model: 'gpt-4o-mini-tts' });
    const r = await tts.synthesize({ text: 'hello there', outWav: out, provider: 'openai', signal: sig() });
    expect(r.durationSeconds).toBe(1.5);
    expect(seen?.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(seen?.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(seen?.body).toMatchObject({ model: 'gpt-4o-mini-tts', voice: 'alloy', input: 'hello there', response_format: 'wav' });
    expect(readFileSync(out).length).toBeGreaterThan(44);
  });

  it('OpenAI without a key asks for one; HTTP errors never contain the key', async () => {
    const out = path.join(makeTempDir('dc-voice-'), 'o.wav');
    const none = new OpenAiTts({ secrets: secrets(), voice: 'a', model: 'm' });
    await expect(none.synthesize({ text: 'x', outWav: out, provider: 'openai', signal: sig() })).rejects.toMatchObject({ code: 'VOICE_KEY_MISSING' });
    const fetchFn = (() => Promise.resolve(new Response(`bad key ${KEY}`, { status: 401 }))) as unknown as typeof fetch;
    const bad = new OpenAiTts({ secrets: secrets({ openai: KEY }), fetch: fetchFn, voice: 'a', model: 'm' });
    const err = await bad.synthesize({ text: 'x', outWav: out, provider: 'openai', signal: sig() }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'VOICE_AUTH' });
    expect((err as Error).message).not.toContain(KEY);
    expect(existsSync(out)).toBe(false);
  });

  it('ElevenLabs wraps PCM into a wav with the right duration', async () => {
    const out = path.join(makeTempDir('dc-voice-'), 'e.wav');
    let url = '';
    let key = '';
    const fetchFn = ((u: string, init: RequestInit) => {
      url = u;
      key = (init.headers as Record<string, string>)['xi-api-key'] ?? '';
      return Promise.resolve(new Response(new Uint8Array(Buffer.alloc(22050 * 2 * 2)), { status: 200 }));
    }) as unknown as typeof fetch;
    const tts = new ElevenLabsTts({ secrets: secrets({ elevenlabs: 'el-key-123456' }), fetch: fetchFn, voiceId: 'voice1' });
    const r = await tts.synthesize({ text: 'hi', outWav: out, provider: 'elevenlabs', signal: sig() });
    expect(r.durationSeconds).toBe(2);
    expect(url).toContain('/v1/text-to-speech/voice1?output_format=pcm_22050');
    expect(key).toBe('el-key-123456');
  });

  it('aborts an in-flight request', async () => {
    const ac = new AbortController();
    const fetchFn = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('The operation was aborted'))))) as unknown as typeof fetch;
    const tts = new OpenAiTts({ secrets: secrets({ openai: KEY }), fetch: fetchFn, voice: 'a', model: 'm' });
    const p = tts.synthesize({ text: 'x', outWav: path.join(makeTempDir('dc-voice-'), 'a.wav'), provider: 'openai', signal: ac.signal });
    setTimeout(() => ac.abort(), 30);
    await expect(p).rejects.toMatchObject({ code: 'ABORTED' });
  });
});

describe('VoiceRouter', () => {
  it('dispatches on provider', async () => {
    const router = new VoiceRouter({
      none: new NoVoice(),
      piper: { synthesize: () => Promise.resolve({ durationSeconds: 9 }) },
      openai: { synthesize: () => Promise.resolve({ durationSeconds: 8 }) },
      elevenlabs: { synthesize: () => Promise.resolve({ durationSeconds: 7 }) }
    });
    const base = { text: 'one two', outWav: 'x', signal: sig() };
    expect((await router.synthesize({ ...base, provider: 'piper' })).durationSeconds).toBe(9);
    expect((await router.synthesize({ ...base, provider: 'none' })).durationSeconds).toBe(0.8);
  });
});


describe('cloud voice timeout (C-17)', () => {
  const KEY = 'sk-test-0123456789abcdefghij';
  it('gives up on a stalled request with a readable error, without the key', async () => {
    const fetchFn = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
    const tts = new OpenAiTts({ secrets: secrets({ openai: KEY }), fetch: fetchFn, voice: 'a', model: 'm', timeoutMs: 30 });
    const err = (await tts.synthesize({ provider: 'openai', text: 'hi', outWav: path.join(makeTempDir(), 'o.wav'), signal: new AbortController().signal }).catch((e: unknown) => e)) as PortError;
    expect(err.code).toBe('VOICE_FAILED');
    expect(err.message).toContain('did not answer');
    expect(err.message).not.toContain(KEY);
  });
});