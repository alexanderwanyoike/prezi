import type { TranscriptWord } from '../../shared/transcript';
import type { SpeechPart } from './speech-parts';

function partAt(parts: readonly SpeechPart[], include: (part: SpeechPart) => boolean) {
  return parts.filter(include).at(-1) ?? parts[0];
}

export function recordingWords(
  words: readonly TranscriptWord[],
  parts: readonly SpeechPart[],
): TranscriptWord[] {
  return words.map((word) => {
    const first = partAt(parts, (part) => part.condensedMs <= word.startMs);
    const last = partAt(parts, (part) => part.condensedMs < word.endMs);
    if (!first || !last) return word;
    const startMs = Math.min(first.endMs, first.startMs + word.startMs - first.condensedMs);
    // A word cannot continue over a removed pause.
    const endMs =
      first === last
        ? Math.min(first.endMs, first.startMs + word.endMs - first.condensedMs)
        : first.endMs;
    return { ...word, startMs, endMs };
  });
}
