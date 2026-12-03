import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Maximize, X } from 'lucide-react';
import { presentationTheme } from '../../shared/presentation-theme';
import type { Project } from '../../shared/project';
import { navigate, startPosition } from '../../shared/presentation/navigation';
import { presentationAction } from '../../shared/presentation/keyboard';
import { ANIMATION_MS, ScenePlayer } from './ScenePlayer';
import { TransitionLayer } from './TransitionLayer';
import type { SlideMotion } from './TransitionLayer';
import { useVoicePresentation } from './useVoicePresentation';
import { useConnectedClock } from './useConnectedClock';
import { usePresentationStep } from './usePresentationStep';
import type { SceneProps } from './SlideScene';

interface Props {
  project: Project;
  revision: number;
  exit: (error?: string) => void;
}
export function PresentationView({ project, revision, exit }: Props): React.JSX.Element {
  const { transitionMs } = presentationTheme(project.theme);
  const [position, setPosition] = useState(() => startPosition(project));
  const [outgoing, setOutgoing] = useState<SceneProps | null>(null);
  const [motion, setMotion] = useState<SlideMotion | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { busy, playing, generation, begin, ready, locked } = usePresentationStep(
    position.slideId,
    position.reveal,
    ANIMATION_MS,
    () => {
      setOutgoing(null);
      setMotion(null);
    },
  );
  const index = Math.max(
    0,
    project.slides.findIndex((slide) => slide.id === position.slideId),
  );
  const slide = project.slides[index];
  const reveal = slide?.stage ? 0 : Math.min(position.reveal, slide?.reveals.length ?? 0);
  const connected = useConnectedClock(slide);
  const moveConnected = connected.move;
<<<<<<< HEAD
  const { heldClock } = connected;
  const voice = useVoicePresentation(slide?.id, revision, !!slide?.stage?.phrases);
  const voiceMode = voice.plan !== null;
  const stepId = voiceMode ? voice.stepId : connected.clock?.starts.at(-1)?.stepId;
=======
  const { heldClock, depart } = connected;
  const stepId = connected.clock?.starts.at(-1)?.stepId;
>>>>>>> feature/link-steps-to-words
  const activeSlideId = slide?.id;
  const sceneReady = useCallback(() => {
    if (activeSlideId) ready(activeSlideId, reveal);
  }, [activeSlideId, reveal, ready]);
  useEffect(() => {
    if (activeSlideId && (activeSlideId !== position.slideId || reveal !== position.reveal)) {
      begin(activeSlideId, reveal, ANIMATION_MS);
      setOutgoing(null);
      setMotion(null);
      setPosition({ slideId: activeSlideId, reveal });
    }
  }, [activeSlideId, reveal, position.slideId, position.reveal, begin]);
  useEffect(() => {
    if (activeSlideId)
      void window.prezi
        .publishView({
          presentation: { slideId: activeSlideId, reveal, ...(stepId ? { stepId } : {}) },
        })
        .then((result) => {
          if (!result.ok) setError(result.error.message);
        });
  }, [activeSlideId, reveal, stepId]);
  useEffect(
    () => () => {
      void window.prezi.publishView({ presentation: null });
    },
    [],
  );

  const leave = useCallback((): void => {
    void window.prezi
      .fullscreen(false)
      .then((result) => {
        exit(result.ok ? undefined : result.error.message);
      })
      .catch(() => {
        exit('Fullscreen could not be changed. The editor is available.');
      });
  }, [exit]);
  const move = useCallback(
    (direction: 'advance' | 'back'): void => {
      if (locked() || voiceMode) return;
      if (moveConnected(direction)) return;
      const next = navigate(project, position, direction);
      if (next.slideId === position.slideId && next.reveal === position.reveal) return;
      if (next.slideId !== position.slideId && slide)
        setOutgoing({
          slide,
          theme: project.theme,
          fonts: project.fonts,
          images: project.images,
          reveal,
          stageClock: heldClock(),
          slideNumber: index + 1,
          slideCount: project.slides.length,
          definition: project.scenes?.[slide.scene?.definitionId ?? ''],
        });
      const changingSlide = next.slideId !== position.slideId;
      if (changingSlide) depart(next.slideId, direction);
      setMotion(
        changingSlide
          ? { definition: project.transition, durationMs: transitionMs, navigation: direction }
          : null,
      );
      begin(next.slideId, next.reveal, changingSlide ? transitionMs : ANIMATION_MS);
      setPosition(next);
    },
    [
      index,
      position,
      project,
      reveal,
      slide,
      transitionMs,
      locked,
      begin,
      moveConnected,
      heldClock,
<<<<<<< HEAD
      voiceMode,
=======
      depart,
>>>>>>> feature/link-steps-to-words
    ],
  );
  useEffect(() => {
    function keydown(event: KeyboardEvent): void {
      const typing =
        (event.target instanceof Element &&
          !!event.target.closest('input,textarea,select,[contenteditable="true"]')) ||
        (event.key !== 'Escape' &&
          event.target instanceof Element &&
          !!event.target.closest('video,[data-media-controls]'));
      if (
        !typing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        [' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)
      )
        event.preventDefault();
      const action = presentationAction(event, typing, locked());
      if (action === 'exit') {
        event.preventDefault();
        leave();
      } else if (action) move(action);
    }
    window.addEventListener('keydown', keydown);
    return () => {
      window.removeEventListener('keydown', keydown);
    };
  }, [leave, move, locked]);
  if (!slide) return <main role="alert">The presentation has no slides.</main>;
  const scene: SceneProps = {
    slide,
    theme: project.theme,
    fonts: project.fonts,
    images: project.images,
    reveal,
    stageClock: voiceMode ? voice.clock : connected.clock,
    voiceTrack: voice.plan?.track,
    onStageFrame: voiceMode ? voice.recordFrame : connected.recordFrame,
    slideNumber: index + 1,
    slideCount: project.slides.length,
    definition: project.scenes?.[slide.scene?.definitionId ?? ''],
  };
  return (
    <main className={`presenting ${fullscreen ? 'is-fullscreen' : ''}`}>
      <div className="presentation-stage-wrap">
        <section
          className="presentation-stage"
          aria-label="Presentation stage"
          data-slide={index + 1}
          data-reveal={reveal}
          data-busy={busy}
          data-mode={voiceMode ? 'voice' : 'live'}
          data-step={stepId}
        >
          {[...(outgoing ? [outgoing] : []), scene].map((layer) => {
            const leaving = layer.slide.id !== slide.id;
            return (
              <TransitionLayer
                motion={motion}
                playing={playing}
                generation={generation}
                leaving={leaving}
                key={`${layer.slide.id}:${voiceMode ? 'voice' : 'live'}`}
              >
                <ScenePlayer
                  scene={layer}
                  still={leaving}
                  onReady={leaving ? undefined : sceneReady}
                />
              </TransitionLayer>
            );
          })}
        </section>
      </div>
      {!voiceMode && slide.stage?.phrases && (voice.timeline?.problems.length || voice.error) ? (
        <div className="voice-playback-problems" role="status">
          {voice.error && <p>{voice.error}</p>}
          {voice.timeline?.problems.map((problem) => (
            <p key={`${problem.stepId ?? 'track'}:${problem.code}`}>{problem.message}</p>
          ))}
        </div>
      ) : null}
      <div className="presenter-toolbar">
        <button type="button" onClick={leave}>
          <X size={14} />
          Back to editor
        </button>
        <span className="presenter-hint">
          {voiceMode ? (
            'VOICE PLAYBACK'
          ) : (
            <>
              SPACE / NEXT <span>·</span> ← / BACK <span>·</span> ESC / LEAVE
            </>
          )}
        </span>
        <div>
          {slide.stage?.phrases &&
            (voiceMode ? (
              <button
                type="button"
                onClick={() => {
                  voice.stop();
                  connected.reset();
                }}
              >
                Live mode
              </button>
            ) : (
              <button
                type="button"
                disabled={
                  busy || voice.loading || !voice.timeline || voice.timeline.problems.length > 0
                }
                onClick={() => {
                  void voice.start().then((started) => {
                    if (started) connected.reset();
                  });
                }}
              >
                {voice.loading ? 'Preparing voice' : 'Play voice'}
              </button>
            ))}
          <button
            type="button"
            className="icon-button"
            aria-label={slide.stage ? 'Previous step' : 'Previous reveal'}
            disabled={busy || voiceMode}
            onClick={() => {
              move('back');
            }}
          >
            <ArrowLeft size={16} />
          </button>
          <span className="small">
            {index + 1} / {project.slides.length}
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label={slide.stage ? 'Next step' : 'Next reveal'}
            disabled={busy || voiceMode}
            onClick={() => {
              move('advance');
            }}
          >
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              void window.prezi.fullscreen(true).then((result) => {
                if (result.ok) setFullscreen(true);
                else setError(result.error.message);
              });
            }}
          >
            <Maximize size={14} />
            Full screen
          </button>
        </div>
      </div>
      {error && (
        <div className="presentation-error" role="alert">
          {error}
        </div>
      )}
    </main>
  );
}
