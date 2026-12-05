import type { VoiceLink } from '../../shared/voice-link';
import type { VoicePhrase } from '../../shared/voice-phrase';
import type { TranscriptWord } from '../../shared/transcript';
import { includesSpokenWord } from '../../shared/presentation/voice-timeline';

const normalized = (word: string) =>
  word.normalize('NFKC').toLowerCase().replace(/\p{P}/gu, '').trim();

export function retakeWordLink(
  link: VoiceLink,
  original: VoicePhrase,
  replacement: VoicePhrase,
  oldLine: readonly TranscriptWord[],
  newLine: readonly TranscriptWord[],
): VoiceLink {
  const oldWord = oldLine.find(({ position }) => position === link.wordPosition);
  if (link.needsCheck || !oldWord || !includesSpokenWord(original, oldWord))
    return { ...link, needsCheck: true };
  const name = normalized(oldWord.text);
  if (!name || oldLine.filter(({ text }) => normalized(text) === name).length !== 1)
    return { ...link, needsCheck: true };
  const matches = newLine.filter(({ text }) => normalized(text) === name);
  const match = matches[0];
  if (matches.length !== 1 || !match || !includesSpokenWord(replacement, match))
    return { ...link, needsCheck: true };
  return { ...link, wordPosition: match.position, needsCheck: false };
}
