import type { ProjectOwner } from '../project/project-owner';
import { voiceTimeline } from '../../shared/presentation/voice-timeline';
import type { VoiceTimeline } from '../../shared/presentation/voice-timeline';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { linkedWords } from './linked-words';

export async function readVoiceTimeline(
  owner: ProjectOwner,
  slideId: string,
  expectedRevision: number,
): Promise<Result<VoiceTimeline>> {
  const snapshot = owner.snapshot();
  if (snapshot.revision !== expectedRevision)
    return failure('CONFLICT', 'Read the latest revision before checking voice links.');
  const stage = snapshot.project.slides.find(({ id }) => id === slideId)?.stage;
  if (!stage) return failure('NOT_FOUND', 'The connected stage no longer exists.');
  const words = await linkedWords(stage.phrases ?? [], stage.links ?? [], (id) =>
    owner.readTranscript(id),
  );
  if (owner.snapshot().revision !== expectedRevision)
    return failure('CONFLICT', 'The project changed while checking voice links.');
  return { ok: true, value: voiceTimeline(stage, words) };
}
