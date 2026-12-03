import type { ProjectOwner } from '../project/project-owner';
import type { MediaWork } from '../media/media-work';
import type { SnapshotAssets } from './snapshot-assets';
import type { ExportRequest } from '../../shared/export';
import type { Result } from '../../shared/result';
import { failure } from '../../shared/result';
import { freezeVoiceScene } from './freeze-voice-scene';
import { joinVoiceWithTool } from '../voice/join-voice';
import { captureVoiceFrames } from './capture-voice-frames';
import { encodeMp4 } from './encode-mp4';
import type { EncodedMp4 } from './encode-mp4';

export interface ExportOutcome extends EncodedMp4 {
  elapsedMs: number;
  scenePeakBytes: number | null;
}

export function exportVoiceScene(
  owner: ProjectOwner,
  work: MediaWork,
  assets: SnapshotAssets,
  request: ExportRequest,
  editorPid: number,
  signal: AbortSignal,
  progress: (frames: number, total: number) => void,
  started: () => void,
  replaceExisting = false,
): Promise<Result<ExportOutcome>> {
  return work.run(
    async (tool) => {
      const start = performance.now();
      const frozen = await freezeVoiceScene(
        owner,
        assets,
        request.slideId,
        request.expectedRevision,
        signal,
      );
      if (!frozen.ok) return frozen;
      try {
        const { project, timeline } = frozen.value;
        const phrases = project.slides.find(({ id }) => id === request.slideId)?.stage?.phrases;
        if (!phrases) return failure('INVALID_INPUT', 'The stage has no approved voice track.');
        progress(0, timeline.frameCount);
        const joined = await joinVoiceWithTool(
          tool,
          { cuts: phrases, takes: project.takes ?? [], pathForTake: frozen.value.assets.path },
          signal,
        );
        if (!joined.ok) return joined;
        try {
          let scenePeakBytes: number | null = null;
          const result = await encodeMp4(
            tool,
            {
              path: request.path,
              audio: joined.value.path,
              frames: timeline.frameCount,
              durationMs: timeline.durationMs,
              replaceExisting,
            },
            async (sink, frameSignal) => {
              const captured = await captureVoiceFrames(
                frozen.value,
                frameSignal,
                editorPid,
                sink,
                (frames) => {
                  progress(frames, timeline.frameCount);
                },
              );
              if (!captured.ok) return captured;
              scenePeakBytes = captured.value.peakBytes;
              return { ok: true, value: captured.value.frames };
            },
            signal,
          );
          return result.ok
            ? {
                ok: true,
                value: { ...result.value, elapsedMs: performance.now() - start, scenePeakBytes },
              }
            : result;
        } finally {
          await joined.value.dispose().catch(() => undefined);
        }
      } finally {
        await frozen.value.assets.dispose().catch(() => undefined);
      }
    },
    signal,
    started,
  );
}
