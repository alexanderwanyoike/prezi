import type { VoicePhrase } from '../../shared/voice-phrase';
import type { VoiceLink } from '../../shared/voice-link';
import type { TranscriptWord } from '../../shared/transcript';
import type { WordLookup } from '../../shared/presentation/voice-timeline';
import type { Result } from '../../shared/result';

export async function linkedWords(
  phrases: readonly VoicePhrase[],
  links: readonly VoiceLink[],
  readTranscript: (takeId: string) => Promise<Result<TranscriptWord[]>>,
): Promise<WordLookup> {
  const positions = new Map<string, Set<number>>();
  links.forEach((link) => {
    const takeId = phrases.find(({ id }) => id === link.phraseId)?.takeId;
    if (!takeId) return;
    const group = positions.get(takeId) ?? new Set<number>();
    group.add(link.wordPosition);
    positions.set(takeId, group);
  });
  const words = new Map<string, Map<number, TranscriptWord>>();
  await [...positions.entries()].reduce<Promise<void>>(
    (previous, [takeId, group]) =>
      previous.then(async () => {
        const transcript = await readTranscript(takeId);
        if (!transcript.ok) return;
        const selected = new Map<number, TranscriptWord>();
        group.forEach((position) => {
          const word = transcript.value[position];
          if (word) selected.set(position, word);
        });
        words.set(takeId, selected);
      }),
    Promise.resolve(),
  );
  return (takeId, position) => words.get(takeId)?.get(position);
}
