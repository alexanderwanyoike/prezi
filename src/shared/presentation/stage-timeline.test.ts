import { expect, test } from 'vitest';
import { stageTimeline, validationFrames, stagePreviewPlan } from './stage-timeline';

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

test('maps connected preview times to exact frames and rejects invalid requests', () => {
  expect(stagePreviewPlan(steps, { stepId: 'filter', timeMs: 2000 })).toMatchObject({
    ok: true,
    value: { frame: 61 },
  });
  expect(stagePreviewPlan(steps, { stepId: 'filter', timeMs: 4000 })).toMatchObject({
    ok: true,
    value: { frame: 121 },
  });
  expect(stagePreviewPlan(steps, { stepId: 'missing', timeMs: 0 })).toMatchObject({
    ok: false,
    error: { code: 'NOT_FOUND' },
  });
  expect(stagePreviewPlan(steps, { stepId: 'filter', timeMs: 4001 })).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
});
