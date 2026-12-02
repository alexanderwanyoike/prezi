import type { ConnectedStage } from '../../shared/connected-stage';
import type { VoicePhrase } from '../../shared/voice-phrase';
import type { VoiceLink } from '../../shared/voice-link';
import { includesSpokenWord } from '../../shared/presentation/voice-timeline';
import type { WordLookup } from '../../shared/presentation/voice-timeline';

export function reconcileVoiceLinks(
  stage: ConnectedStage,
  phrases: readonly VoicePhrase[],
  word: WordLookup,
): VoiceLink[] | undefined {
  return stage.links?.map((link) => {
    const previous = stage.phrases?.find(({ id }) => id === link.phraseId);
    const phrase = phrases.find(({ id }) => id === link.phraseId);
    const spoken = phrase && word(phrase.takeId, link.wordPosition);
    const needsCheck =
      link.needsCheck ||
      !previous ||
      !phrase ||
      previous.takeId !== phrase.takeId ||
      !spoken ||
      !includesSpokenWord(phrase, spoken);
    return { ...link, needsCheck };
  });
}
