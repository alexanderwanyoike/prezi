import { Easing } from 'remotion';
import type { ConnectedStep } from '../connected-stage';
import { stageFps } from './stage-clock';
import type { StageClock } from './stage-clock';

export type CameraPosition = ConnectedStep['camera'];
interface CameraMove {
  from: CameraPosition;
  to: CameraPosition;
  start: number;
  duration: number;
}

const origin: CameraPosition = { x: 0, y: 0, zoom: 1 };
const ease = Easing.inOut((value) => Easing.cubic(value));

function sample(move: CameraMove, frame: number): CameraPosition {
  if (move.duration === 0 || frame >= move.start + move.duration) return move.to;
  const progress = ease(Math.max(0, (frame - move.start) / move.duration));
  return {
    x: move.from.x + (move.to.x - move.from.x) * progress,
    y: move.from.y + (move.to.y - move.from.y) * progress,
    zoom: move.from.zoom + (move.to.zoom - move.from.zoom) * progress,
  };
}

export function cameraAtFrame(
  steps: readonly ConnectedStep[],
  starts: StageClock['starts'],
  frame: number,
): CameraPosition {
  const opening = steps[0]?.camera ?? origin;
  const move = starts.slice(1).reduce<CameraMove>(
    (previous, start) => {
      const step = steps.find(({ id }) => id === start.stepId);
      if (!step || start.frame > frame) return previous;
      return {
        from: sample(previous, start.frame),
        to: step.camera,
        start: start.frame,
        duration: Math.ceil((step.moveMs * stageFps) / 1000),
      };
    },
    { from: opening, to: opening, start: 0, duration: 0 },
  );
  return sample(move, frame);
}

export function depthTransform(camera: CameraPosition, factor: number) {
  if (!Number.isFinite(factor) || factor < 0 || factor > 1)
    throw new Error('The depth factor must be between zero and one.');
  const zoom = 1 + (camera.zoom - 1) * factor;
  const scale = zoom / camera.zoom;
  return {
    x: camera.x - camera.x * factor * scale,
    y: camera.y - camera.y * factor * scale,
    scale,
  };
}
