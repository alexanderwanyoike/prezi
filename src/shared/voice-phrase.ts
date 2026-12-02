import { z } from 'zod';
import { transcriptWordLimit } from './voice-take';
import { voiceCutSchema, voiceCutLimit, voiceCutsSchema } from './voice-cut';

const wordPosition = z
  .number()
  .int()
  .min(0)
  .max(transcriptWordLimit - 1);
export const voicePhraseSchema = voiceCutSchema
  .safeExtend({
    id: z.uuid(),
    firstWord: wordPosition,
    lastWord: wordPosition,
  })
  .refine((phrase) => phrase.firstWord <= phrase.lastWord);
export type VoicePhrase = z.infer<typeof voicePhraseSchema>;

export const voicePhrasesSchema = z
  .array(voicePhraseSchema)
  .min(1)
  .max(voiceCutLimit)
  .refine(
    (phrases) =>
      new Set(phrases.map(({ id }) => id)).size === phrases.length &&
      voiceCutsSchema.safeParse(phrases).success,
    'Phrases need unique IDs and a bounded total duration.',
  );
