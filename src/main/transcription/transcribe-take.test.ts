import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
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
      resolve('tests/fixtures/whisper/jfk.wav'),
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

test.skipIf(process.env.PREZI_TEST_WHISPER !== '1')(
  'keeps words out of a long pause in the recording',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'prezi-long-pause-'));
    try {
      const path = join(directory, 'paused.wav');
      await promisify(execFile)('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-i',
        resolve('tests/fixtures/whisper/jfk.wav'),
        '-filter_complex',
        '[0:a]atrim=0:6.4,asetpts=N/SR/TB[a];[0:a]atrim=6.4,asetpts=N/SR/TB[b];anullsrc=r=16000:cl=mono,atrim=0:5[s];[a][s][b]concat=n=3:v=0:a=1',
        '-ar',
        '16000',
        '-ac',
        '1',
        path,
      ]);
      const runner = new TranscribeTake(new MediaWork(new RenderWork()));
      const result = await runner.run(
        path,
        { ...take, name: 'paused.wav', durationMs: 16000 },
        new AbortController().signal,
      );
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value.filter(({ startMs, endMs }) => endMs > 6700 && startMs < 11100)).toEqual(
        [],
      );
      expect(
        result.value.find(({ text }) => text.toLowerCase().startsWith('can'))?.startMs,
      ).toBeGreaterThan(11100);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  60000,
);
