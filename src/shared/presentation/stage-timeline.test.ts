import { expect, test } from 'vitest';
import { stageTimeline, validationFrames } from './stage-timeline';

const steps = [
  { id: 'opening', name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  { id: 'filter', name: 'Filter', camera: { x: 700, y: 0, zoom: 1 }, moveMs: 4000 },
  { id: 'outlet', name: 'Outlet', camera: { x: 1400, y: 0, zoom: 1 }, moveMs: 2000 },
];

test('samples opening and every later start, middle and end on one timeline', () => {
  const timeline = stageTimeline(steps);
  if (!timeline.ok) throw new Error(timeline.error.message);
  expect(validationFrames(timeline.value).map(({ frame }) => frame)).toEqual([
    0, 1, 61, 121, 122, 152, 182,
  ]);
  expect(stageTimeline(steps.map((step) => ({ ...step, moveMs: 3600000 })))).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
});
