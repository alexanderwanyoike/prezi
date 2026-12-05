import { mkdtemp, readFile, rm, writeFile, readdir, link, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { encodeMp4 } from './encode-mp4';
import { streamFrames } from './frame-sequence';
import { failure } from '../../shared/result';

vi.mock('node:fs/promises', { spy: true });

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

test('publishes a checked MP4 on a filesystem without hard links', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-export-no-link-'));
  const audio = join(directory, 'voice.wav');
  const output = join(directory, 'video.mp4');
  const { signal } = new AbortController();
  const work = new MediaWork(new RenderWork());
  const hardLink = vi
    .mocked(link)
    .mockRejectedValueOnce(Object.assign(new Error('Unsupported'), { code: 'EPERM' }));
  try {
    await writeFile(audio, voiceRecording(100));
    const result = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          { path: output, audio, frames: 3, durationMs: 100 },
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
    expect(result).toMatchObject({ ok: true, value: { path: output } });
    expect((await readFile(output)).subarray(4, 8).toString()).toBe('ftyp');
    expect(await readdir(directory)).toEqual(['video.mp4', 'voice.wav']);
  } finally {
    expect(hardLink).toHaveBeenCalled();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test('cancels an export during the fallback copy and removes its output', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-export-copy-cancel-'));
  const audio = join(directory, 'voice.wav');
  const output = join(directory, 'video.mp4');
  const controller = new AbortController();
  const { signal } = controller;
  const work = new MediaWork(new RenderWork());
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(link).mockRejectedValueOnce(Object.assign(new Error('Unsupported'), { code: 'EPERM' }));
  vi.mocked(copyFile).mockImplementationOnce(async (source, destination, mode) => {
    controller.abort();
    await actual.copyFile(source, destination, mode);
  });
  try {
    await writeFile(audio, voiceRecording(100));
    const result = await work.run(
      (tool) =>
        encodeMp4(
          tool,
          { path: output, audio, frames: 3, durationMs: 100 },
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
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(await readdir(directory)).toEqual(['voice.wav']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test.each([
  ['missing encoder', failure('NOT_FOUND', 'FFmpeg not found')],
  ['full disk', failure('MEDIA_TOOL_FAILED', 'No space left on device')],
  ['stuck encoder', failure('MEDIA_TIMEOUT', 'The encoder timed out')],
  [
    'invalid output',
    { ok: true as const, value: { stdout: '{}', stderr: '', elapsedMs: 0, peakBytes: null } },
  ],
])('does not publish an output after %s', async (_name, response) => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-export-failure-'));
  const path = join(directory, 'video.mp4');
  try {
    const result = await encodeMp4(
      async ({ command, args }) => {
        if (command === 'ffmpeg') {
          const temporary = args.at(-1);
          if (!temporary) throw new Error('Missing temporary path');
          await writeFile(temporary, 'partial');
        }
        return response;
      },
      { path, audio: join(directory, 'voice.wav'), frames: 3, durationMs: 100 },
      () => Promise.resolve({ ok: true, value: 3 }),
      new AbortController().signal,
    );
    expect(result.ok).toBe(false);
    expect(await readdir(directory)).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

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
