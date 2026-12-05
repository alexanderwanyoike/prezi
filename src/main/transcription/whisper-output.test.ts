import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { parseWhisperOutput } from './whisper-output';

const token = (text: string, from: number, to: number, tDtw = from / 10) => ({
  text,
  offsets: { from, to },
  t_dtw: tDtw,
});
const fixture = JSON.stringify({
  transcription: [
    {
      offsets: { from: 0, to: 1200 },
      tokens: [
        token('[_BEG_]', 0, 0, -1),
        token(' Hello', 100, 220),
        token(' again', 250, 400),
        token(' test', 500, 650),
        token('ing', 650, 830),
        token('.', 830, 900),
        token('[_TT_60]', 1200, 1200, -1),
      ],
    },
  ],
});

test('reads full Whisper JSON into stable word positions and combined word pieces', () => {
  expect(parseWhisperOutput(fixture, 1200)).toEqual({
    ok: true,
    value: [
      { position: 0, text: 'Hello', startMs: 100, endMs: 220 },
      { position: 1, text: 'again', startMs: 250, endMs: 400 },
      { position: 2, text: 'testing.', startMs: 500, endMs: 900 },
    ],
  });
});

test('gives a zero-length word the time until the next word or the segment end', () => {
  const output = JSON.stringify({
    transcription: [
      {
        offsets: { from: 0, to: 1200 },
        tokens: [
          token(' over', 100, 220),
          token(' my', 220, 220),
          token(' slides', 300, 450),
          token(' now', 1000, 1000),
          token('[_TT_60]', 1200, 1200, -1),
        ],
      },
    ],
  });
  expect(parseWhisperOutput(output, 1200)).toEqual({
    ok: true,
    value: [
      { position: 0, text: 'over', startMs: 100, endMs: 220 },
      { position: 1, text: 'my', startMs: 220, endMs: 300 },
      { position: 2, text: 'slides', startMs: 300, endMs: 450 },
      { position: 3, text: 'now', startMs: 1000, endMs: 1200 },
    ],
  });
});

test('rejects truncated, untimed, overlapping, out of range and oversized output', () => {
  const samples = [
    '{',
    fixture.replace('"t_dtw":10', '"t_dtw":-1'),
    fixture.replace('"from":250', '"from":190'),
    fixture.replace('"to":900', '"to":1500'),
    ' '.repeat(16 * 1024 * 1024 + 1),
  ];
  samples.forEach((sample) => {
    expect(parseWhisperOutput(sample, 1200)).toMatchObject({ ok: false });
  });
});

test('reads the saved full output from the public recording', async () => {
  const result = parseWhisperOutput(
    await readFile(resolve('tests/fixtures/whisper/jfk.json'), 'utf8'),
    11000,
  );
  if (!result.ok) throw new Error(result.error.message);
  expect(result.value[0]).toMatchObject({ position: 0, text: 'And', startMs: 320, endMs: 400 });
  expect(result.value.at(-1)?.endMs).toBeLessThanOrEqual(11000);
  expect(result.value.length).toBeGreaterThan(15);
});
