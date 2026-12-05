import { readFile, stat, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { transcriptByteLimit, transcriptWordsSchema } from '../../shared/transcript';
import type { TranscriptWord } from '../../shared/transcript';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

const fileSchema = z.object({ takeId: z.uuid(), words: transcriptWordsSchema });
export async function readTranscriptFile(
  path: string,
  takeId: string,
  wordCount: number,
  durationMs: number,
): Promise<Result<TranscriptWord[]>> {
  try {
    if ((await stat(path)).size > transcriptByteLimit)
      return failure('INVALID_INPUT', 'The transcript is too large.');
    const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
    const checked = fileSchema.safeParse(raw);
    if (
      !checked.success ||
      checked.data.takeId !== takeId ||
      checked.data.words.length !== wordCount ||
      (checked.data.words.at(-1)?.endMs ?? 0) > durationMs
    )
      return failure('INVALID_INPUT', 'The saved transcript is invalid.');
    return { ok: true, value: checked.data.words };
  } catch {
    return failure('IO_ERROR', 'The transcript file is missing or unreadable.');
  }
}

export async function writeTranscriptFile(
  path: string,
  takeId: string,
  words: TranscriptWord[],
  durationMs: number,
): Promise<Result<void>> {
  const checked = fileSchema.safeParse({ takeId, words });
  if (!checked.success || (words.at(-1)?.endMs ?? 0) > durationMs)
    return failure('INVALID_INPUT', 'The transcript words are invalid.');
  const content = JSON.stringify(checked.data);
  if (Buffer.byteLength(content) > transcriptByteLimit)
    return failure('INVALID_INPUT', 'The transcript is too large.');
  try {
    await writeFile(path, content, { mode: 0o600, flag: 'wx' });
    return { ok: true, value: undefined };
  } catch {
    return failure('IO_ERROR', 'Could not save the transcript.');
  }
}
