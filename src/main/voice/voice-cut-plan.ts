import { voiceCutsSchema } from '../../shared/voice-cut';
import type { VoiceCut } from '../../shared/voice-cut';
import type { VoiceTake } from '../../shared/voice-take';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export interface VoiceJoinInput {
  cuts: readonly VoiceCut[];
  takes: readonly VoiceTake[];
  pathForTake: (id: string) => string | undefined;
}
export interface PlannedCut extends VoiceCut {
  extension: VoiceTake['extension'];
  path: string;
}
export function planVoiceCuts(input: VoiceJoinInput): Result<PlannedCut[]> {
  const parsed = voiceCutsSchema.safeParse(input.cuts);
  if (!parsed.success)
    return failure(
      'INVALID_INPUT',
      'Choose one to 100 valid cuts with a total length of at most one hour.',
    );
  return parsed.data.reduce<Result<PlannedCut[]>>(
    (result, cut) => {
      if (!result.ok) return result;
      const take = input.takes.find(({ id }) => id === cut.takeId);
      if (!take) return failure('NOT_FOUND', 'A voice take no longer exists.');
      if (cut.endMs > take.durationMs)
        return failure('INVALID_INPUT', 'A cut exceeds the recording length.');
      const path = input.pathForTake(cut.takeId);
      if (!path) return failure('NOT_FOUND', 'A voice recording file is missing.');
      return { ok: true, value: [...result.value, { ...cut, extension: take.extension, path }] };
    },
    { ok: true, value: [] },
  );
}
