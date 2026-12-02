import { z } from 'zod';
import { voiceCutSchema } from './voice-cut';
import { transcriptWordLimit } from './voice-take';

const position = z
  .number()
  .int()
  .min(0)
  .max(transcriptWordLimit - 1);
export const retakeSelectionSchema = z
  .object({
    phraseId: z.uuid(),
    firstWord: position,
    lastWord: position,
    replacement: voiceCutSchema
      .safeExtend({ firstWord: position, lastWord: position })
      .refine((phrase) => phrase.firstWord <= phrase.lastWord),
  })
  .refine((request) => request.firstWord <= request.lastWord);
export type RetakeSelection = z.infer<typeof retakeSelectionSchema>;
export const retakeRequestSchema = retakeSelectionSchema.safeExtend({
  requestId: z.string().min(1).max(100),
  expectedRevision: z.number().int().nonnegative(),
  slideId: z.uuid(),
});
export type RetakeRequest = z.infer<typeof retakeRequestSchema>;
