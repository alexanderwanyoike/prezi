import type { ConnectedStep } from '../connected-stage';
import { failure } from '../result';
import type { Result } from '../result';
import { stageFps, stageFrameLimit } from './stage-clock';
import type { StageClock } from './stage-clock';

export interface StepRange {
  step: ConnectedStep;
  start: number;
  end: number;
}

function stepEndMs(step: ConnectedStep): number {
  return Math.max(step.moveMs, step.holdMs ?? step.moveMs);
}

export function stageTimeline(steps: readonly ConnectedStep[]): Result<StepRange[]> {
  return steps.reduce<Result<StepRange[]>>(
    (result, step) => {
      if (!result.ok) return result;
      const previous = result.value.at(-1);
      const start = previous ? previous.end + 1 : 0;
      const end = start + Math.ceil((stepEndMs(step) * stageFps) / 1000);
      if (end > stageFrameLimit)
        return failure(
          'INVALID_INPUT',
          `${step.name}: the connected steps exceed a one-hour timeline.`,
        );
      return { ok: true, value: [...result.value, { step, start, end }] };
    },
    { ok: true, value: [] },
  );
}

export function validationFrames(timeline: readonly StepRange[]) {
  return timeline.flatMap(({ step, start, end }) => {
    const frames = [...new Set([start, Math.floor((start + end) / 2), end])];
    return frames.map((frame) => ({
      step,
      frame,
      elapsedMs: Math.round(((frame - start) * 1000) / stageFps),
    }));
  });
}

export function timelineClock(timeline: readonly StepRange[], frame: number): StageClock {
  return {
    starts: timeline.map(({ step, start }) => ({ stepId: step.id, frame: start })),
    seekFrame: frame,
    seekVersion: 0,
  };
}
