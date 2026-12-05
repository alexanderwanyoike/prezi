import { expect, test } from 'vitest';
import { recordingWords } from './recording-words';

const parts = [
  { startMs: 850, endMs: 4150, condensedMs: 0 },
  { startMs: 5850, endMs: 9650, condensedMs: 3300 },
];
const word = (position: number, text: string, startMs: number, endMs: number) => ({
  position,
  text,
  startMs,
  endMs,
});

test('moves word times from the speech clock back to the recording', () => {
  expect(
    recordingWords(
      [
        word(0, 'one', 100, 500),
        word(1, 'two', 3200, 3400),
        word(2, 'three', 3300, 3600),
        word(3, 'four', 7000, 7110),
      ],
      parts,
    ),
  ).toEqual([
    word(0, 'one', 950, 1350),
    word(1, 'two', 4050, 4150),
    word(2, 'three', 5850, 6150),
    word(3, 'four', 9550, 9650),
  ]);
});
