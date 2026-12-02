import { useCallback, useEffect, useRef, useState } from 'react';
import type { Slide } from '../../shared/project';
import { initialStageClock, moveStageClock } from '../../shared/presentation/stage-clock';
import type { StageClock } from '../../shared/presentation/stage-clock';

interface Entry {
  slideId: string;
  clock: StageClock;
}

export function useConnectedClock(slide: Slide | undefined) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const frame = useRef({ slideId: '', value: 0 });
  const slideId = slide?.id ?? '';
  const steps = slide?.stage?.steps;
  let clock: StageClock | undefined;
  if (steps) {
    if (
      entry?.slideId === slideId &&
      entry.clock.starts.every((start, index) => steps[index]?.id === start.stepId)
    ) {
      clock = entry.clock;
    } else {
      clock = initialStageClock(steps);
    }
  }
  const latest = useRef(clock);
  latest.current = clock;
  if (frame.current.slideId !== slideId) frame.current = { slideId, value: 0 };
  useEffect(() => {
    setEntry((previous) => (previous?.slideId === slideId ? previous : null));
  }, [slideId]);

  const move = useCallback(
    (direction: 'advance' | 'back'): boolean => {
      if (!steps || !latest.current) return false;
      const { current } = latest;
      const next = moveStageClock(steps, current, direction, frame.current.value);
      if (next === current) return false;
      if (next.seekVersion !== current.seekVersion) frame.current.value = next.seekFrame;
      latest.current = next;
      setEntry({ slideId, clock: next });
      return true;
    },
    [steps, slideId],
  );

  const recordFrame = useCallback(
    (value: number, seekVersion: number): void => {
      if (frame.current.slideId === slideId && latest.current?.seekVersion === seekVersion)
        frame.current.value = value;
    },
    [slideId],
  );

  const heldClock = useCallback(
    () =>
      clock && {
        ...clock,
        seekFrame: frame.current.value,
        seekVersion: clock.seekVersion + 1,
      },
    [clock],
  );

  const reset = useCallback(() => {
    frame.current = { slideId, value: 0 };
    latest.current = steps ? initialStageClock(steps) : undefined;
    setEntry(null);
  }, [slideId, steps]);
  return { clock, move, recordFrame, heldClock, reset };
}
