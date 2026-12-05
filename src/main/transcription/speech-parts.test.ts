import { expect, test } from 'vitest';
import { speechLengthMs, speechParts } from './speech-parts';

const metadata = (lines: string[]) => lines.join('\n');

test('keeps padded speech between long pauses on one shorter clock', () => {
  const log = metadata([
    'frame:16   pts:32768   pts_time:0.682667',
    'lavfi.silence_start=0',
    'lavfi.silence_end=1',
    'lavfi.silence_duration=1',
    'lavfi.silence_start=4',
    'lavfi.silence_end=6',
    'lavfi.silence_start=9.5',
  ]);
  const parts = speechParts(log, 10000);
  expect(parts).toEqual([
    { startMs: 850, endMs: 4150, condensedMs: 0 },
    { startMs: 5850, endMs: 9650, condensedMs: 3300 },
  ]);
  expect(speechLengthMs(parts)).toBe(7100);
});

test('uses the whole recording when it finds no speech or no pause', () => {
  const whole = [{ startMs: 0, endMs: 2000, condensedMs: 0 }];
  expect(speechParts('', 2000)).toEqual(whole);
  expect(speechParts(metadata(['lavfi.silence_start=0', 'lavfi.silence_end=2']), 2000)).toEqual(
    whole,
  );
});

test('ignores short sounds between long pauses, such as key clicks', () => {
  const log = [
    'lavfi.silence_start=0',
    'lavfi.silence_end=1',
    'lavfi.silence_start=1.2',
    'lavfi.silence_end=3',
    'lavfi.silence_start=5',
  ].join('\n');
  expect(speechParts(log, 6000)).toEqual([{ startMs: 2850, endMs: 5150, condensedMs: 0 }]);
});
