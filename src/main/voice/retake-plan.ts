import type { ConnectedStage } from '../../shared/connected-stage';
import type { RetakeSelection } from '../../shared/retake';
import { voicePhrasesSchema } from '../../shared/voice-phrase';
import type { VoicePhrase } from '../../shared/voice-phrase';
import type { VoiceLink } from '../../shared/voice-link';
import type { TranscriptWord } from '../../shared/transcript';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { retakeWordLink } from './retake-link';
import { phraseAdjustmentLimitMs, validPhraseTimes } from './validate-phrases';

export interface RetakePlan {
  phrases: VoicePhrase[];
  links: VoiceLink[];
}
export function retakePlan(
  stage: ConnectedStage,
  request: RetakeSelection,
  oldWords: readonly TranscriptWord[],
  newWords: readonly TranscriptWord[],
  splitIds: { prefix: string; suffix: string },
): Result<RetakePlan> {
  const original = stage.phrases?.find(({ id }) => id === request.phraseId);
  if (!original || !stage.phrases)
    return failure('NOT_FOUND', 'The approved phrase no longer exists.');
  const first = oldWords[request.firstWord];
  const last = oldWords[request.lastWord];
  if (
    !first ||
    !last ||
    request.firstWord < original.firstWord ||
    request.lastWord > original.lastWord ||
    request.firstWord > request.lastWord
  )
    return failure('INVALID_INPUT', 'Choose a line within the approved phrase.');
  const start = request.firstWord === original.firstWord ? original.startMs : first.startMs;
  const end = request.lastWord === original.lastWord ? original.endMs : last.endMs;
  if (start < original.startMs || end > original.endMs || start >= end)
    return failure('INVALID_INPUT', 'The line lies outside the original cut.');
  const previousWord = oldWords[request.firstWord - 1];
  const nextWord = oldWords[request.lastWord + 1];
  const keepPrefix = request.firstWord > original.firstWord;
  const keepSuffix = request.lastWord < original.lastWord;
  if ((keepPrefix && !previousWord) || (keepSuffix && !nextWord))
    return failure('INVALID_INPUT', 'The words next to the retake are missing.');
  const prefix =
    keepPrefix && previousWord
      ? {
          ...original,
          id: splitIds.prefix,
          lastWord: request.firstWord - 1,
          endMs: Math.min(start, previousWord.endMs + phraseAdjustmentLimitMs),
        }
      : undefined;
  const suffix =
    keepSuffix && nextWord
      ? {
          ...original,
          id: splitIds.suffix,
          firstWord: request.lastWord + 1,
          startMs: Math.max(end, nextWord.startMs - phraseAdjustmentLimitMs),
        }
      : undefined;
  if (
    (prefix && !validPhraseTimes(prefix, oldWords)) ||
    (suffix && !validPhraseTimes(suffix, oldWords))
  )
    return failure('INVALID_INPUT', 'The retake cuts do not match the adjacent words.');
  const replacement = { ...request.replacement, id: original.id };
  const phrases = stage.phrases.flatMap((phrase) =>
    phrase.id !== original.id
      ? [phrase]
      : [...(prefix ? [prefix] : []), replacement, ...(suffix ? [suffix] : [])],
  );
  if (!voicePhrasesSchema.safeParse(phrases).success)
    return failure('INVALID_INPUT', 'The retake exceeds the voice track limits.');
  const oldLine = oldWords.slice(request.firstWord, request.lastWord + 1);
  if (!newWords[replacement.firstWord] || !newWords[replacement.lastWord])
    return failure('INVALID_INPUT', 'Choose valid replacement words.');
  const newLine = newWords.slice(replacement.firstWord, replacement.lastWord + 1);
  if (!newLine.length) return failure('INVALID_INPUT', 'Choose valid replacement words.');
  const links = (stage.links ?? []).map((link) => {
    if (link.phraseId !== original.id) return link;
    if (link.wordPosition < request.firstWord && prefix) return { ...link, phraseId: prefix.id };
    if (link.wordPosition > request.lastWord && suffix) return { ...link, phraseId: suffix.id };
    return retakeWordLink(link, original, replacement, oldLine, newLine);
  });
  return { ok: true, value: { phrases, links } };
}
