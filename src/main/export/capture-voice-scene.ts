import type { ProjectOwner } from '../project/project-owner';
import type { RenderWork } from '../source/render-work';
import type { Result } from '../../shared/result';
import type { SnapshotAssets } from './snapshot-assets';
import { freezeVoiceScene } from './freeze-voice-scene';
import { captureVoiceFrames } from './capture-voice-frames';
import type { FrameCaptureResult } from './capture-voice-frames';
import type { FrameSink } from './frame-sequence';

export function captureVoiceScene(
  owner: ProjectOwner,
  work: RenderWork,
  registry: SnapshotAssets,
  request: { slideId: string; expectedRevision: number; editorPid: number },
  signal: AbortSignal,
  sink: FrameSink,
  progress?: (completed: number) => void,
): Promise<Result<FrameCaptureResult>> {
  return work.run(async () => {
    const frozen = await freezeVoiceScene(
      owner,
      registry,
      request.slideId,
      request.expectedRevision,
      signal,
    );
    if (!frozen.ok) return frozen;
    try {
      return await captureVoiceFrames(frozen.value, signal, request.editorPid, sink, progress);
    } finally {
      await frozen.value.assets.dispose().catch(() => undefined);
    }
  }, signal);
}
