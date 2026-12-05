import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import type { TranscriptWord } from '../../shared/transcript';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { suggestCuts } from './suggest-cuts';

test('suggests the center of nearby pauses on real audio, with deterministic word-time fallbacks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-pauses-'));
  const path = join(directory, 'test.wav');
  const continuous = join(directory, 'continuous.wav');
  const bytes = voiceRecording(1000);
  const full = voiceRecording(1000);
  for (let index = 0; index < 16000; index += 1) {
    const time = index / 16;
    bytes.writeInt16LE(
      (time >= 100 && time < 250) || (time >= 750 && time < 900) ? 0 : 8000,
      44 + index * 2,
    );
    full.writeInt16LE(8000, 44 + index * 2);
  }
  await writeFile(path, bytes);
  await writeFile(continuous, full);
  const take = {
    id: crypto.randomUUID(),
    name: 'Test.wav',
    extension: 'wav' as const,
    durationMs: 1000,
  };
  const words: TranscriptWord[] = [
    { position: 0, text: 'Hello', startMs: 300, endMs: 500 },
    { position: 1, text: 'there', startMs: 510, endMs: 700 },
  ];
  const work = new MediaWork(new RenderWork());
  const { signal } = new AbortController();
  try {
    const input = { path, take, words, firstWord: 0, lastWord: 1 };
    const first = await suggestCuts(work, input, signal);
    expect(first).toEqual({
      ok: true,
      value: {
        takeId: take.id,
        firstWord: 0,
        lastWord: 1,
        startMs: 175,
        endMs: 825,
        startSource: 'pause',
        endSource: 'pause',
      },
    });
    expect(await suggestCuts(work, input, signal)).toEqual(first);
    expect(await suggestCuts(work, { ...input, path: continuous }, signal)).toMatchObject({
      ok: true,
      value: { startMs: 300, endMs: 700, startSource: 'word', endSource: 'word' },
    });
    expect(
      await suggestCuts(
        work,
        { ...input, words: [{ position: 0, text: 'All', startMs: 0, endMs: 1000 }], lastWord: 0 },
        signal,
      ),
    ).toMatchObject({
      ok: true,
      value: { startMs: 0, endMs: 1000, startSource: 'word', endSource: 'word' },
    });
    expect(await suggestCuts(work, { ...input, lastWord: 10 }, signal)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_INPUT' },
    });
    const cancelled = new AbortController();
    cancelled.abort();
    expect(await suggestCuts(work, input, cancelled.signal)).toMatchObject({
      ok: false,
      error: { code: 'CANCELLED' },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
