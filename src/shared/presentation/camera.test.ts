import { expect, test } from 'vitest';
import { cameraPositionSchema } from '../connected-stage';
import { cameraAtFrame, depthTransform } from './camera';

const steps = [
  { id: 'opening', name: 'Opening', camera: { x: 0, y: 0, zoom: 1 }, moveMs: 0 },
  { id: 'second', name: 'Second', camera: { x: 1000, y: 200, zoom: 2 }, moveMs: 4000 },
  { id: 'third', name: 'Third', camera: { x: 2000, y: 400, zoom: 1 }, moveMs: 1000 },
];
const starts = [
  { stepId: 'opening', frame: 0 },
  { stepId: 'second', frame: 30 },
  { stepId: 'third', frame: 90 },
];

test('continues a camera move from its interpolated position when another step starts', () => {
  const middle = { x: 500, y: 100, zoom: 1.5 };
  expect(cameraAtFrame(steps, starts.slice(0, 2), 90)).toEqual(middle);
  expect(cameraAtFrame(steps, starts, 90)).toEqual(middle);
  expect(cameraAtFrame(steps, starts, 105)).toEqual({ x: 1250, y: 250, zoom: 1.25 });
  expect(cameraAtFrame(steps, starts, 200)).toEqual(steps[2]?.camera);
  expect(cameraAtFrame(steps, starts, 105)).toEqual(cameraAtFrame(steps, starts, 105));
});

test('moves far layers less than the near layer within the camera transform', () => {
  const camera = { x: 100, y: 50, zoom: 2 };
  const far = depthTransform(camera, 0.3);
  expect(far.scale * camera.zoom).toBeCloseTo(1.3);
  expect((far.x - camera.x) * camera.zoom).toBeCloseTo(-39);
  expect((far.y - camera.y) * camera.zoom).toBeCloseTo(-19.5);
  expect(depthTransform(camera, 1)).toEqual({ x: 0, y: 0, scale: 1 });
});

test('rejects camera coordinates, zoom and depth outside their limits', () => {
  expect(cameraPositionSchema.safeParse({ x: 100001, y: 0, zoom: 1 }).success).toBe(false);
  expect(cameraPositionSchema.safeParse({ x: 0, y: 0, zoom: 9 }).success).toBe(false);
  expect(() => depthTransform({ x: 0, y: 0, zoom: 1 }, 1.1)).toThrow('depth factor');
});
