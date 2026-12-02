import { z } from 'zod';
import type { ConnectedStep } from '../connected-stage';

export const stageFps = 30;
export const stageFrameLimit = stageFps * 60 * 60 - 1;
const frameSchema = z.number().int().min(0).max(stageFrameLimit);

export const stageClockSchema = z.object({
  starts: z.array(z.object({ stepId: z.uuid(), frame: frameSchema })).max(100),
  seekFrame: frameSchema,
  seekVersion: z.number().int().nonnegative(),
});
export type StageClock = z.infer<typeof stageClockSchema>;

export function initialStageClock(steps: readonly ConnectedStep[]): StageClock {
  const opening = steps[0];
  return {
    starts: opening ? [{ stepId: opening.id, frame: 0 }] : [],
    seekFrame: 0,
    seekVersion: 0,
  };
}

export function moveStageClock(
  steps: readonly ConnectedStep[],
  clock: StageClock,
  direction: 'advance' | 'back',
  frame: number,
): StageClock {
  const current = clock.starts.at(-1);
  const next = steps[clock.starts.length];
  if (direction === 'advance' && current && next) {
    const start = Math.min(stageFrameLimit, Math.max(current.frame, Math.round(frame)));
    return { ...clock, starts: [...clock.starts, { stepId: next.id, frame: start }] };
  }
  if (direction === 'back' && clock.starts.length > 1) {
    const starts = clock.starts.slice(0, -1);
    const previous = starts.at(-1);
    const step = previous && steps.find(({ id }) => id === previous.stepId);
    if (previous && step)
      return {
        starts,
        seekFrame: Math.min(
          stageFrameLimit,
          previous.frame + Math.ceil((step.moveMs * stageFps) / 1000),
        ),
        seekVersion: clock.seekVersion + 1,
      };
  }
  return clock;
}
