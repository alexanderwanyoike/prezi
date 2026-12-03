// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';
import { createProject } from '../../shared/project';
import type { Slide } from '../../shared/project';
import { useConnectedClock } from './useConnectedClock';

test('returns from the next slide to the last displayed connected frame', () => {
  const [first] = createProject().slides;
  if (!first) throw new Error('Missing slide');
  const steps = [
    { id: crypto.randomUUID(), name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
    { id: crypto.randomUUID(), name: 'Next', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  ];
  const connected: Slide = { ...first, stage: { steps } };
  const next: Slide = { ...first, id: crypto.randomUUID() };
  const { result, rerender } = renderHook(({ slide }) => useConnectedClock(slide), {
    initialProps: { slide: connected },
  });
  act(() => {
    result.current.recordFrame(40, 0);
    result.current.move('advance');
    result.current.recordFrame(200, 0);
    result.current.depart(next.id, 'advance');
  });
  rerender({ slide: next });
  act(() => {
    result.current.depart(connected.id, 'back');
  });
  rerender({ slide: connected });
  expect(result.current.clock).toMatchObject({
    starts: [{ frame: 0 }, { frame: 40 }],
    seekFrame: 200,
    held: true,
  });
});
