import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { encodeMp4 } from './encode-mp4';
import { streamFrames } from './frame-sequence';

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
