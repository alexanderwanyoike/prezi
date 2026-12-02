import { z } from 'zod';
import { voiceDurationLimit, transcriptWordLimit } from './voice-take';

export const transcriptByteLimit = 4 * 1024 * 1024;
export { transcriptWordLimit } from './voice-take';
export const transcriptWordSchema = z.object({
  position: z
    .number()
    .int()
    .min(0)
    .max(transcriptWordLimit - 1),
  text: z.string().min(1).max(200),
  startMs: z.number().int().min(0).max(voiceDurationLimit),
  endMs: z.number().int().positive().max(voiceDurationLimit),
});
export type TranscriptWord = z.infer<typeof transcriptWordSchema>;
export const transcriptWordsSchema = z
  .array(transcriptWordSchema)
  .max(transcriptWordLimit)
  .refine((words) =>
    words.every(
      (word, index) =>
        word.position === index &&
        word.startMs < word.endMs &&
        word.startMs >= (words[index - 1]?.endMs ?? 0),
    ),
  );
export const transcriptReferenceSchema = z.object({
  id: z.uuid(),
  wordCount: z.number().int().min(0).max(transcriptWordLimit),
});
export type TranscriptReference = z.infer<typeof transcriptReferenceSchema>;
