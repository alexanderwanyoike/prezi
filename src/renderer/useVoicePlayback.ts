import { useEffect, useRef, useState } from 'react';
import type { VoiceAudition, VoiceVersion } from '../shared/voice-review';

interface ActiveAudio {
  audio: HTMLAudioElement;
  audition: VoiceAudition;
  version: VoiceVersion;
}

function release(active: ActiveAudio | null): void {
  if (!active) return;
  const { audio } = active;
  audio.onended = null;
  audio.ontimeupdate = null;
  audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  void window.prezi.releaseVoice(active.audition.id);
}

export function useVoicePlayback(proposalId: string) {
  const current = useRef<ActiveAudio | null>(null);
  const generation = useRef(0);
  const [version, setVersion] = useState<VoiceVersion | null>(null);
  const [playing, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [proposalAuditionId, setProposalAuditionId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      generation.current += 1;
      release(current.current);
      current.current = null;
    },
    [],
  );

  const stop = () => {
    generation.current += 1;
    release(current.current);
    current.current = null;
    setVersion(null);
    setPlaying(false);
    setPositionMs(0);
    setDurationMs(0);
    setProposalAuditionId(null);
    setBusy(false);
  };

  const toggle = async (next: VoiceVersion): Promise<void> => {
    setError(null);
    const active = current.current;
    if (active?.version === next && !active.audio.paused) {
      active.audio.pause();
      setPlaying(false);
      return;
    }
    let target = active?.version === next ? active : null;
    generation.current += 1;
    const attempt = generation.current;
    setBusy(true);
    try {
      if (!target) {
        release(active);
        current.current = null;
        setVersion(null);
        setPlaying(false);
        setPositionMs(0);
        setDurationMs(0);
        setProposalAuditionId(null);
        const result = await window.prezi.listenVoice({ proposalId, version: next });
        if (attempt !== generation.current) {
          if (result.ok) void window.prezi.releaseVoice(result.value.id);
          return;
        }
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        const audio = new Audio(result.value.url);
        audio.preload = 'auto';
        audio.ontimeupdate = () => {
          setPositionMs(Math.round(audio.currentTime * 1000));
        };
        audio.onended = () => {
          setPlaying(false);
        };
        audio.onerror = () => {
          setPlaying(false);
          setError('The voice audio could not play.');
        };
        target = { audio, audition: result.value, version: next };
        current.current = target;
        setVersion(next);
        setDurationMs(result.value.durationMs);
      }
      await target.audio.play();
      if (attempt !== generation.current) return;
      setPlaying(true);
      if (next === 'proposed') setProposalAuditionId(target.audition.id);
    } catch {
      if (attempt === generation.current) setError('The voice audio could not play.');
    } finally {
      if (attempt === generation.current) setBusy(false);
    }
  };

  const seek = (milliseconds: number) => {
    if (current.current) {
      current.current.audio.currentTime = milliseconds / 1000;
      setPositionMs(milliseconds);
    }
  };

  return {
    version,
    playing,
    positionMs,
    durationMs,
    proposalAuditionId,
    busy,
    error,
    toggle,
    stop,
    seek,
  };
}
