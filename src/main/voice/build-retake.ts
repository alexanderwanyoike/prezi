import type { ProjectOwner } from '../project/project-owner';
import type { RetakeRequest } from '../../shared/retake';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { retakePlan } from './retake-plan';
import type { RetakePlan } from './retake-plan';

export async function buildRetake(
  owner: ProjectOwner,
  request: RetakeRequest,
): Promise<Result<RetakePlan>> {
  const snapshot = owner.snapshot();
  if (snapshot.revision !== request.expectedRevision)
    return failure('CONFLICT', 'Read the latest project revision before proposing a retake.');
  const stage = snapshot.project.slides.find(({ id }) => id === request.slideId)?.stage;
  const original = stage?.phrases?.find(({ id }) => id === request.phraseId);
  if (!stage || !original)
    return failure('NOT_FOUND', 'Choose a line in an approved voice phrase.');
  const oldWords = await owner.readTranscript(original.takeId);
  if (!oldWords.ok) return oldWords;
  const newWords = await owner.readTranscript(request.replacement.takeId);
  if (!newWords.ok) return newWords;
  return retakePlan(stage, request, oldWords.value, newWords.value, {
    prefix: crypto.randomUUID(),
    suffix: crypto.randomUUID(),
  });
}
