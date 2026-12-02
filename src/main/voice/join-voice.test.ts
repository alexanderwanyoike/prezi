import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { voiceRecording } from '../../../tests/fixtures/voice-recording';
import { MediaWork } from '../media/media-work';
import { RenderWork } from '../source/render-work';
import { joinVoice } from './join-voice';

function samples(wav: Buffer): Buffer {
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const length = wav.readUInt32LE(offset + 4);
    if (wav.toString('ascii', offset, offset + 4) === 'data')
      return wav.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length + (length % 2);
  }
  throw new Error('No sample data');
}

test('joins exact samples from different takes with short fades and no length change', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prezi-join-test-'));
  const firstPath = join(directory, 'First.wav');
  const secondPath = join(directory, 'Second.wav');
  const first = voiceRecording(1000);
  const second = voiceRecording(1000);
  for (let index = 0; index < 16000; index += 1) {
    first.writeInt16LE(index < 4000 ? 1000 : 6000, 44 + index * 2);
    second.writeInt16LE(index < 8000 ? -3000 : -12000, 44 + index * 2);
  }
  await writeFile(firstPath, first);
  await writeFile(secondPath, second);
  const take1 = {
    id: crypto.randomUUID(),
    name: 'First.wav',
    extension: 'wav' as const,
    durationMs: 1000,
  };
  const take2 = { ...take1, id: crypto.randomUUID(), name: 'Second.wav' };
  const cuts = [
    { takeId: take2.id, startMs: 600, endMs: 850 },
    { takeId: take1.id, startMs: 300, endMs: 500 },
  ];
  const input = {
    cuts,
    takes: [take1, take2],
    pathForTake: (id: string) => (id === take1.id ? firstPath : secondPath),
  };
  try {
    const joined = await joinVoice(
      new MediaWork(new RenderWork()),
      input,
      new AbortController().signal,
    );
    if (!joined.ok) throw new Error(joined.error.message);
    const output = samples(await readFile(joined.value.path));
    expect(joined.value.durationMs).toBe(450);
    expect(output.length).toBe(450 * 48 * 2);
    expect(output.readInt16LE(0)).toBe(0);
    expect(output.readInt16LE(100 * 48 * 2)).toBeCloseTo(-12000, -1);
    expect(output.readInt16LE(250 * 48 * 2)).toBe(0);
    expect(output.readInt16LE(350 * 48 * 2)).toBeCloseTo(6000, -1);
    expect(await readFile(firstPath)).toEqual(first);
    expect(await readFile(secondPath)).toEqual(second);
    await joined.value.dispose();
    await expect(access(joined.value.path)).rejects.toThrow();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);

test('rejects empty, out-of-range and missing cuts before creating output', async () => {
  const work = new MediaWork(new RenderWork());
  const take = {
    id: crypto.randomUUID(),
    name: 'Missing.wav',
    extension: 'wav' as const,
    durationMs: 1000,
  };
  const input = { takes: [take], pathForTake: () => undefined };
  const signal = new AbortController().signal;
  expect(await joinVoice(work, { ...input, cuts: [] }, signal)).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
  expect(
    await joinVoice(
      work,
      { ...input, cuts: [{ takeId: take.id, startMs: 900, endMs: 1100 }] },
      signal,
    ),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  expect(
    await joinVoice(
      work,
      { ...input, cuts: [{ takeId: take.id, startMs: 10, endMs: 100 }] },
      signal,
    ),
  ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
});
