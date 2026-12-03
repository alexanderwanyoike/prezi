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

test('samples the opening and later holds through the greater of hold and move time', () => {
  const heldSteps = steps.map((step, index) => ({
    ...step,
    holdMs: [5000, 6000, 1000][index],
  }));
  const timeline = stageTimeline(heldSteps);
  if (!timeline.ok) throw new Error(timeline.error.message);
  expect(timeline.value.map(({ start, end }) => [start, end])).toEqual([
    [0, 150],
    [151, 331],
    [332, 392],
  ]);
  expect(
    validationFrames(timeline.value).map(({ step, frame, elapsedMs }) => [
      step.id,
      frame,
      elapsedMs,
    ]),
  ).toEqual([
    ['opening', 0, 0],
    ['opening', 75, 2500],
    ['opening', 150, 5000],
    ['filter', 151, 0],
    ['filter', 241, 3000],
    ['filter', 331, 6000],
    ['outlet', 332, 0],
    ['outlet', 362, 1000],
    ['outlet', 392, 2000],
  ]);
});

test('previews opening and later holds at their requested time through the step end', () => {
  const heldSteps = steps.map((step, index) => ({
    ...step,
    holdMs: [5000, 6000, 1000][index],
  }));
  expect(stagePreviewPlan(heldSteps)).toMatchObject({ ok: true, value: { frame: 0 } });
  expect(stagePreviewPlan(heldSteps, { stepId: 'opening', timeMs: 2500 })).toMatchObject({
    ok: true,
    value: { frame: 75 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'opening', timeMs: 5000 })).toMatchObject({
    ok: true,
    value: { frame: 150 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'filter', timeMs: 4000 })).toMatchObject({
    ok: true,
    value: { frame: 271 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'filter', timeMs: 5000 })).toMatchObject({
    ok: true,
    value: { frame: 301 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'filter', timeMs: 6000 })).toMatchObject({
    ok: true,
    value: { frame: 331 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'outlet', timeMs: 2000 })).toMatchObject({
    ok: true,
    value: { frame: 392 },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'opening', timeMs: 5001 })).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
  expect(stagePreviewPlan(heldSteps, { stepId: 'filter', timeMs: 6001 })).toMatchObject({
    ok: false,
    error: { code: 'INVALID_INPUT' },
  });
});
