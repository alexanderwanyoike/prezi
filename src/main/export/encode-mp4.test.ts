import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { encodeMp4 } from './encode-mp4';
import { streamFrames } from './frame-sequence';
import { failure } from '../../shared/result';

test('encodes and validates every HD frame and the audio before publishing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-export-test-'));
  const audio = join(directory, 'voice.wav');
  const output = join(directory, 'video.mp4');
  const { signal } = new AbortController();
  const work = new MediaWork(new RenderWork());
  await writeFile(audio, voiceRecording(1000));
  try {
    const result = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          {
            path: output,
            audio,
            frames: 30,
            durationMs: 1000,
          },
          (send, frameSignal) =>
            streamFrames(
              30,
              (frame) =>
                Promise.resolve({ ok: true, value: Buffer.alloc(1920 * 1080 * 4, frame * 4) }),
              send,
              frameSignal,
            ),
          signal,
        ),
      signal,
    );
    expect(result).toMatchObject({ ok: true, value: { frames: 30, path: output } });
    const bytes = await readFile(output);
    expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
    expect(await readdir(directory)).toEqual(expect.arrayContaining(['voice.wav', 'video.mp4']));
    const existing = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          {
            path: output,
            audio,
            frames: 30,
            durationMs: 1000,
          },
          () => {
            throw new Error('An existing file must not be encoded');
          },
          signal,
        ),
      signal,
    );
    expect(existing).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await readFile(output)).toEqual(bytes);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test('preserves a file that appears during capture and cleans a failed export', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-export-race-'));
  const audio = join(directory, 'voice.wav');
  const output = join(directory, 'existing.mp4');
  const { signal } = new AbortController();
  const work = new MediaWork(new RenderWork());
  const input = { path: output, audio, frames: 3, durationMs: 100 };
  await writeFile(audio, voiceRecording(100));
  try {
    const result = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          input,
          (send, frameSignal) =>
            streamFrames(
              3,
              (frame) => Promise.resolve({ ok: true, value: Buffer.alloc(1920 * 1080 * 4, frame) }),
              async (frame, bytes, abortSignal) => {
                if (frame === 0) await writeFile(output, 'existing');
                return send(frame, bytes, abortSignal);
              },
              frameSignal,
            ),
          signal,
        ),
      signal,
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await readFile(output, 'utf8')).toBe('existing');
    expect(await readdir(directory)).toEqual(expect.arrayContaining(['voice.wav', 'existing.mp4']));
    await rm(output);
    const failed = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          input,
          () => Promise.resolve(failure('IO_ERROR', 'Capture failed')),
          signal,
        ),
      signal,
    );
    expect(failed).toMatchObject({ ok: false, error: { code: 'IO_ERROR' } });
    expect(await readdir(directory)).toEqual(['voice.wav']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test('preserves an existing MP4 after a failed owner replacement and replaces it only after verification', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-owner-export-'));
  const audio = join(directory, 'voice.wav');
  const output = join(directory, 'existing.mp4');
  const { signal } = new AbortController();
  const work = new MediaWork(new RenderWork());
  const input = { path: output, audio, frames: 3, durationMs: 100, replaceExisting: true };
  await writeFile(audio, voiceRecording(100));
  await writeFile(output, 'Original');
  try {
    const failed = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          input,
          () => Promise.resolve(failure('IO_ERROR', 'Capture failed')),
          signal,
        ),
      signal,
    );
    expect(failed).toMatchObject({ ok: false, error: { code: 'IO_ERROR' } });
    expect(await readFile(output, 'utf8')).toBe('Original');
    const complete = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          input,
          (send, frameSignal) =>
            streamFrames(
              3,
              () => Promise.resolve({ ok: true, value: Buffer.alloc(1920 * 1080 * 4) }),
              send,
              frameSignal,
            ),
          signal,
        ),
      signal,
    );
    expect(complete).toMatchObject({ ok: true });
    expect((await readFile(output)).subarray(4, 8).toString()).toBe('ftyp');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
