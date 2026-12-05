import type { VoicePhrase } from '../../shared/voice-phrase';
import type { TranscriptWord } from '../../shared/transcript';
import type { VoiceTake } from '../../shared/voice-take';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export const phraseAdjustmentLimitMs = 500;

export function checkPhraseRegistration(
  phrases: readonly VoicePhrase[],
  takes: readonly VoiceTake[],
): Result<void> {
  return phrases.reduce<Result<void>>(
    (result, phrase) => {
      if (!result.ok) return result;
      const take = takes.find(({ id }) => id === phrase.takeId);
      if (take?.transcriptWordCount === undefined)
        return failure('NOT_FOUND', 'A voice take or its transcript is missing.');
      if (phrase.lastWord >= take.transcriptWordCount || phrase.endMs > take.durationMs)
        return failure('INVALID_INPUT', 'A phrase has words or times outside its take.');
      return { ok: true, value: undefined };
    },
    { ok: true, value: undefined },
  );
}

export function validPhraseTimes(phrase: VoicePhrase, words: readonly TranscriptWord[]): boolean {
  const first = words[phrase.firstWord];
  const last = words[phrase.lastWord];
  return (
    !!first &&
    !!last &&
    phrase.startMs < first.endMs &&
    phrase.endMs > last.startMs &&
    Math.abs(phrase.startMs - first.startMs) <= phraseAdjustmentLimitMs &&
    Math.abs(phrase.endMs - last.endMs) <= phraseAdjustmentLimitMs
  );
}

export async function checkPhraseTimes(
  phrases: readonly VoicePhrase[],
  readTranscript: (takeId: string) => Promise<Result<TranscriptWord[]>>,
  signal: AbortSignal,
): Promise<Result<void>> {
  const ids = [...new Set(phrases.map(({ takeId }) => takeId))];
  return ids.reduce<Promise<Result<void>>>(
    (previous, id) =>
      previous.then(async (result) => {
        if (!result.ok) return result;
        if (signal.aborted) return failure('CANCELLED', 'The proposal was cancelled.');
        const words = await readTranscript(id);
        if (!words.ok) return words;
        const valid = phrases
          .filter(({ takeId }) => takeId === id)
          .every((phrase) => validPhraseTimes(phrase, words.value));
        return valid
          ? { ok: true, value: undefined }
          : failure(
              'INVALID_INPUT',
              'Cuts must be within 500 ms of the selected word boundaries and overlap the selected words.',
            );
      }),
    Promise.resolve({ ok: true, value: undefined }),
  );
}
