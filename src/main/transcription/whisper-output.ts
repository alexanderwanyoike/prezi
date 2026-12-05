import { z } from 'zod';
import { transcriptWordsSchema, transcriptWordLimit } from '../../shared/transcript';
import type { TranscriptWord } from '../../shared/transcript';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export const whisperOutputLimit = 16 * 1024 * 1024;

const offsets = z.object({ from: z.number().int().min(0), to: z.number().int().min(0) });
const outputSchema = z.object({
  transcription: z
    .array(
      z.object({
        offsets,
        tokens: z
          .array(
            z.object({
              text: z.string().max(200),
              offsets,
              t_dtw: z.number().int(),
            }),
          )
          .max(100000),
      }),
    )
    .max(10000),
});

export function parseWhisperOutput(input: string, durationMs: number): Result<TranscriptWord[]> {
  const invalid = () => failure('INVALID_INPUT', 'Whisper returned invalid or untimed words.');
  if (Buffer.byteLength(input) > whisperOutputLimit)
    return failure('INVALID_INPUT', 'Whisper output exceeds 16 MiB.');
  try {
    const raw: unknown = JSON.parse(input);
    const parsed = outputSchema.safeParse(raw);
    if (!parsed.success) return invalid();
    const words: TranscriptWord[] = [];
    // Whisper can give a fast word no length. It then ends where the next word or its segment starts.
    const closeEmptyWord = (endMs: number) => {
      const last = words.at(-1);
      if (last && last.startMs === last.endMs) last.endMs = endMs;
    };
    const valid = parsed.data.transcription.every((segment) => {
      let current: TranscriptWord | undefined;
      const tokensValid = segment.tokens.every((token) => {
        if (/^\[_.*\]$/.test(token.text) && token.t_dtw === -1) return true;
        const { from, to } = token.offsets;
        if (
          token.t_dtw < 0 ||
          from < segment.offsets.from ||
          to > segment.offsets.to ||
          to > durationMs ||
          from > to ||
          from < (words.at(-1)?.endMs ?? 0)
        ) {
          return false;
        }
        const text = token.text.trim();
        if (text.length === 0) return true;
        if (!current || /^\s/.test(token.text)) {
          if (words.length >= transcriptWordLimit) return false;
          closeEmptyWord(from);
          current = { position: words.length, text, startMs: from, endMs: to };
          words.push(current);
        } else {
          current.text += text;
          current.endMs = to;
        }
        return true;
      });
      if (tokensValid) closeEmptyWord(segment.offsets.to);
      return tokensValid;
    });
    const checked = transcriptWordsSchema.safeParse(words);
    return valid && checked.success ? { ok: true, value: checked.data } : invalid();
  } catch {
    return invalid();
  }
}
