import type { ProjectOwner } from '../project/project-owner';
import type { Project } from '../../shared/project';
import type { VoiceTimeline } from '../../shared/presentation/voice-timeline';
import { projectAssets } from '../../shared/project-assets';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { readVoiceTimeline } from '../voice/read-voice-timeline';
import type { FrozenAssets, SnapshotAssets } from './snapshot-assets';

export interface FrozenVoiceScene {
  project: Project;
  slideId: string;
  revision: number;
  timeline: VoiceTimeline;
  assets: FrozenAssets;
}

export async function freezeVoiceScene(
  owner: ProjectOwner,
  registry: SnapshotAssets,
  slideId: string,
  expectedRevision: number,
  signal: AbortSignal,
): Promise<Result<FrozenVoiceScene>> {
  const snapshot = owner.snapshot();
  const timeline = await readVoiceTimeline(owner, slideId, expectedRevision);
  if (!timeline.ok) return timeline;
  const problem = timeline.value.problems[0];
  if (problem) return failure('INVALID_INPUT', problem.message);
  const slide = snapshot.project.slides.find(({ id }) => id === slideId);
  if (!slide?.stage?.phrases || !slide.scene)
    return failure('INVALID_INPUT', 'Choose a connected voice-led scene.');
  if (slide.media?.kind === 'video')
    return failure('INVALID_INPUT', 'Connected video clips are not supported by voice export.');
  const ids = new Set([
    ...(snapshot.project.images ?? []).map(({ id }) => id),
    ...(snapshot.project.fonts ?? []).map(({ id }) => id),
    ...slide.stage.phrases.map(({ takeId }) => takeId),
    ...(slide.media ? [slide.media.id] : []),
  ]);
  const assets = projectAssets(snapshot.project).filter(({ id }) => ids.has(id));
  const paths = new Map(assets.map(({ id }) => [id, owner.mediaPath(id)]));
  const frozen = await registry.freeze(assets, (id) => paths.get(id), signal);
  if (!frozen.ok) return frozen;
  if (
    signal.aborted ||
    owner.snapshot().revision !== expectedRevision ||
    snapshot.revision !== expectedRevision
  ) {
    await frozen.value.dispose().catch(() => undefined);
    return signal.aborted
      ? failure('CANCELLED', 'Frame capture was cancelled.')
      : failure('CONFLICT', 'The project changed while freezing the export snapshot.');
  }
  return {
    ok: true,
    value: {
      project: snapshot.project,
      slideId,
      revision: snapshot.revision,
      timeline: timeline.value,
      assets: frozen.value,
    },
  };
}
