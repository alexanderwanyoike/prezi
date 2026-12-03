import { expect, test } from 'vitest';
import { initialStageClock, moveStageClock, stageFrameLimit } from './stage-clock';

const steps = [
  { id: 'opening', name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  { id: 'second', name: 'Second', camera: { x: 100, y: 0, zoom: 1 }, moveMs: 4000 },
  { id: 'third', name: 'Third', camera: { x: 200, y: 0, zoom: 1 }, moveMs: 1000 },
];

test('starts steps on the ongoing clock and returns to the finished previous step', () => {
  const opening = initialStageClock(steps);
  const second = moveStageClock(steps, opening, 'advance', 30);
  const third = moveStageClock(steps, second, 'advance', 190);
  expect(third.starts).toEqual([
    { stepId: 'opening', frame: 0 },
    { stepId: 'second', frame: 30 },
    { stepId: 'third', frame: 190 },
  ]);
  expect(third.seekVersion).toBe(opening.seekVersion);
  const previous = moveStageClock(steps, third, 'back', 220);
  expect(previous.starts).toEqual(second.starts);
  expect(previous.seekFrame).toBe(190);
  expect(previous.held).toBe(true);
  const backToOpening = moveStageClock(steps, previous, 'back', 190);
  expect(backToOpening.seekFrame).toBe(30);
  expect(backToOpening.held).toBe(true);
  expect(previous.seekVersion).toBe(third.seekVersion + 1);
  expect(moveStageClock(steps, previous, 'advance', 190).starts[2]).toEqual({
    stepId: 'third',
    frame: 190,
  });
  expect(moveStageClock(steps, opening, 'advance', 108001).starts[1]?.frame).toBe(stageFrameLimit);
});

test('live navigation uses the actual departure frame instead of the authored hold length', () => {
  const heldSteps = steps.map((step) => ({ ...step, holdMs: 10000 }));
  const opening = initialStageClock(heldSteps);
  const second = moveStageClock(heldSteps, opening, 'advance', 30);
  const third = moveStageClock(heldSteps, second, 'advance', 190);
  const previous = moveStageClock(heldSteps, third, 'back', 220);
  expect(previous.seekFrame).toBe(190);
  expect(previous.held).toBe(true);
  expect(moveStageClock(heldSteps, previous, 'back', 190).seekFrame).toBe(30);
});
