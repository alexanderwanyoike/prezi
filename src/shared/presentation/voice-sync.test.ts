import { expect, test } from 'vitest';
import { stageFps } from './stage-clock';
import { voiceSyncToleranceSeconds } from './voice-timeline';

test('leaves enough audio correction margin for a rounded step frame', () => {
  expect(voiceSyncToleranceSeconds * 1000 + 1000 / stageFps).toBeLessThanOrEqual(100);
});
