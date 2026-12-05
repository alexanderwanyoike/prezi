import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceTimeline } from '../../shared/presentation/voice-timeline';
import type { VoicePlaybackPlan } from '../../shared/voice-playback';
import type { StageClock } from '../../shared/presentation/stage-clock';

export function useVoicePresentation(
  slideId: string | undefined,
  revision: number,
  hasTrack: boolean,
) {
  const [timeline, setTimeline] = useState<VoiceTimeline | null>(null);
  const [plan, setPlan] = useState<VoicePlaybackPlan | null>(null);
  const [stepId, setStepId] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<VoicePlaybackPlan | null>(null);
  const generation = useRef(0);
  const preparing = useRef(false);
  const release = useCallback(() => {
    generation.current += 1;
    const previous = current.current;
    current.current = null;
    if (previous) void window.prezi.releaseVoicePlayback(previous.id);
    else if (preparing.current) void window.prezi.cancelVoicePreparation();
    preparing.current = false;
  }, []);

  const stop = useCallback(() => {
    release();
    setPlan(null);
    setStepId(undefined);
    setLoading(false);
  }, [release]);

  useEffect(() => {
    stop();
    setTimeline(null);
    setError(null);
    if (!slideId || !hasTrack) return release;
    const attempt = generation.current;
    void window.prezi.voiceTimeline({ slideId, expectedRevision: revision }).then((result) => {
      if (attempt !== generation.current) return;
      if (result.ok) setTimeline(result.value);
      else setError(result.error.message);
    });
    return release;
  }, [slideId, revision, hasTrack, stop, release]);

  const start = async (): Promise<boolean> => {
    if (!slideId || !timeline || timeline.problems.length) return false;
    generation.current += 1;
    const attempt = generation.current;
    preparing.current = true;
    setLoading(true);
    setError(null);
    const prepared = await window.prezi.prepareVoicePlayback({
      slideId,
      expectedRevision: revision,
    });
    if (attempt !== generation.current) {
      if (prepared.ok) void window.prezi.releaseVoicePlayback(prepared.value.id);
      return false;
    }
    preparing.current = false;
    setLoading(false);
    if (!prepared.ok) {
      setError(prepared.error.message);
      return false;
    }
    current.current = prepared.value;
    setPlan(prepared.value);
    setStepId(prepared.value.timeline.starts[0]?.stepId);
    return true;
  };

  const recordFrame = useCallback((frame: number) => {
    const active = current.current;
    if (!active) return;
    const step = [...active.timeline.starts].reverse().find((item) => item.frame <= frame);
    setStepId(step?.stepId);
  }, []);

  const clock: StageClock | undefined = plan
    ? {
        starts: plan.timeline.starts.map(({ stepId: id, frame }) => ({ stepId: id, frame })),
        seekFrame: 0,
        seekVersion: 0,
      }
    : undefined;

  return { timeline, plan, clock, stepId, loading, error, start, stop, recordFrame };
}
