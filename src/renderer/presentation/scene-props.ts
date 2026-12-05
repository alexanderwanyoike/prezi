import type { FrameEditing } from './FrameEditor';
import type { ProjectImage } from '../../shared/project-image';
import type { ProjectFont } from '../../shared/fonts';
import type { PresentationTheme } from '../../shared/presentation-theme';
import type { VoiceTrack } from '../../shared/voice-playback';
import type { StageClock } from '../../shared/presentation/stage-clock';
import type { Slide } from '../../shared/project';
import type { CustomSceneDefinition } from '../../shared/scene-definition';
import type { SceneEditing } from './SceneText';
import type { CustomSceneEditing } from './CustomScenePlayer';

export interface SceneProps extends Record<string, unknown> {
  slide: Slide;
  fonts?: ProjectFont[] | undefined;
  images?: ProjectImage[] | undefined;
  theme?: PresentationTheme | undefined;
  reveal: number;
  stageClock?: StageClock | undefined;
  voiceTrack?: VoiceTrack | undefined;
  onStageFrame?: ((frame: number, seekVersion: number) => void) | undefined;
  slideNumber: number;
  slideCount: number;
  editing?: SceneEditing;
  definition?: CustomSceneDefinition | undefined;
  customEditing?: CustomSceneEditing | undefined;
  mediaEditing?: FrameEditing | undefined;
  mediaActive?: boolean;
  mediaAutoplay?: boolean;
}
