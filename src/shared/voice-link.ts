import { z } from 'zod';
import { transcriptWordLimit } from './voice-take';

export const voiceLinkInputSchema = z.object({
  stepId: z.uuid(),
  phraseId: z.uuid(),
  wordPosition: z
    .number()
    .int()
    .min(0)
    .max(transcriptWordLimit - 1),
});
export const voiceLinkSchema = voiceLinkInputSchema.extend({ needsCheck: z.boolean() });
export type VoiceLink = z.infer<typeof voiceLinkSchema>;
export const voiceLinksSchema = z
  .array(voiceLinkSchema)
  .max(99)
  .refine(
    (links) => new Set(links.map(({ stepId }) => stepId)).size === links.length,
    'Each step can have only one word link.',
  );
export const voiceLinkInputsSchema = z
  .array(voiceLinkInputSchema)
  .max(99)
  .refine(
    (links) => new Set(links.map(({ stepId }) => stepId)).size === links.length,
    'Each step can have only one word link.',
  );
