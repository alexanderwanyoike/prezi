import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { TranscribeTake } from './transcribe-take';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';

const take = {
  id: crypto.randomUUID(),
  name: 'public.wav',
  extension: 'wav' as const,
  durationMs: 11000,
};

test('returns a typed missing model error before conversion', async () => {
  const runner = new TranscribeTake(new MediaWork(new RenderWork()), {
    cli: process.execPath,
    model: resolve('missing-model.bin'),
  });
  expect(
    await runner.run(resolve('missing.wav'), take, new AbortController().signal),
  ).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND' },
  });
});

test.skipIf(process.env.PREZI_TEST_WHISPER !== '1')(
  'transcribes the public Whisper sample with actual tools',
  async () => {
    const runner = new TranscribeTake(new MediaWork(new RenderWork()));
    const result = await runner.run(
      resolve('.scratch/stack-1/transcription/source/samples/jfk.wav'),
      take,
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.length).toBeGreaterThan(15);
    expect(result.value[0]?.text.toLowerCase()).toBe('and');
  },
  30000,
);
