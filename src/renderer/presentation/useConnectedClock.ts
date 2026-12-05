import { useCallback, useRef, useState } from 'react';
import type { Slide } from '../../shared/project';
import { initialStageClock, moveStageClock } from '../../shared/presentation/stage-clock';
import type { StageClock } from '../../shared/presentation/stage-clock';

export function useConnectedClock(slide: Slide | undefined) {
  const [entries, setEntries] = useState<ReadonlyMap<string, StageClock>>(new Map());
  const frame = useRef({ slideId: '', value: 0 });
  const slideId = slide?.id ?? '';
  const steps = slide?.stage?.steps;
  const entry = entries.get(slideId);
  let clock: StageClock | undefined;
  if (steps) {
    if (entry?.starts.every((start, index) => steps[index]?.id === start.stepId)) {
      clock = entry;
    } else {
      clock = initialStageClock(steps);
    }
  }
  const latest = useRef(clock);
  latest.current = clock;
  if (frame.current.slideId !== slideId) frame.current = { slideId, value: clock?.seekFrame ?? 0 };

  const move = useCallback(
    (direction: 'advance' | 'back'): boolean => {
      if (!steps || !latest.current) return false;
      const { current } = latest;
      const next = moveStageClock(steps, current, direction, frame.current.value);
      if (next === current) return false;
      if (next.seekVersion !== current.seekVersion) frame.current.value = next.seekFrame;
      latest.current = next;
      setEntries((previous) => new Map(previous).set(slideId, next));
      return true;
    },
    [steps, slideId],
  );

  const recordFrame = useCallback(
    (value: number, seekVersion: number): void => {
      if (
        frame.current.slideId === slideId &&
        latest.current?.seekVersion === seekVersion &&
        !latest.current.held
      )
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
        held: true,
      },
    [clock],
  );

  const reset = useCallback(() => {
    frame.current = { slideId, value: 0 };
    latest.current = steps ? initialStageClock(steps) : undefined;
    setEntries((previous) => {
      const updated = new Map(previous);
      updated.delete(slideId);
      return updated;
    });
  }, [slideId, steps]);

  const depart = useCallback(
    (nextSlideId: string, direction: 'advance' | 'back'): void => {
      const { current } = latest;
      const { value: departureFrame } = frame.current;
      setEntries((previous) => {
        const updated = new Map(previous);
        if (direction === 'advance') {
          updated.delete(nextSlideId);
          if (current)
            updated.set(slideId, {
              ...current,
              seekFrame: departureFrame,
              seekVersion: current.seekVersion + 1,
              held: true,
            });
        }
        return updated;
      });
    },
    [slideId],
  );

  return { clock, move, recordFrame, heldClock, depart, reset };
}
