import type { TranscriptWord } from '../../shared/transcript';
import type { SpeechPart } from './speech-parts';

export function recordingWords(
  words: readonly TranscriptWord[],
  _parts: readonly SpeechPart[],
): TranscriptWord[] {
  return [...words];
}
