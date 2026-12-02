import type { MediaWork } from '../media/media-work';
import type { VoiceTake } from '../../shared/voice-take';
import type { TranscriptWord } from '../../shared/transcript';
import type { CutSuggestion } from '../../shared/cut-suggestion';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { findPause } from './find-pause';

const searchMs = 500;
export interface SuggestCutsInput {
  path: string;
  take: VoiceTake;
  words: readonly TranscriptWord[];
  firstWord: number;
  lastWord: number;
}

export function suggestCuts(
  work: MediaWork,
  input: SuggestCutsInput,
  signal: AbortSignal,
  started?: () => void,
): Promise<Result<CutSuggestion>> {
  const cancelled = () => signal.aborted;
  const { take, words, path, firstWord, lastWord } = input;
  const first = words[firstWord];
  const last = words[lastWord];
  if (
    !first ||
    !last ||
    firstWord > lastWord ||
    first.position !== firstWord ||
    last.position !== lastWord ||
    first.startMs < 0 ||
    first.startMs >= last.endMs ||
    last.endMs > take.durationMs
  )
    return Promise.resolve(failure('INVALID_INPUT', 'Choose valid ordered words from the take.'));
  return work.run(
    async (tool) => {
      const start = await findPause(
        tool,
        path,
        take.extension,
        Math.max(0, first.startMs - searchMs, words[firstWord - 1]?.endMs ?? 0),
        first.startMs,
        first.startMs,
      );
      if (!start.ok) return start;
      if (cancelled()) return failure('CANCELLED', 'Cut suggestions cancelled.');
      const end = await findPause(
        tool,
        path,
        take.extension,
        last.endMs,
        Math.min(
          take.durationMs,
          last.endMs + searchMs,
          words[lastWord + 1]?.startMs ?? take.durationMs,
        ),
        last.endMs,
      );
      if (!end.ok) return end;
      if (cancelled()) return failure('CANCELLED', 'Cut suggestions cancelled.');
      return {
        ok: true,
        value: {
          takeId: take.id,
          firstWord,
          lastWord,
          startMs: start.value ?? first.startMs,
          endMs: end.value ?? last.endMs,
          startSource: start.value === null ? 'word' : 'pause',
          endSource: end.value === null ? 'word' : 'pause',
        },
      };
    },
    signal,
    started,
  );
}
