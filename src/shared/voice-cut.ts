import { z } from 'zod';
import { voiceDurationLimit } from './voice-take';

export const voiceCutSchema = z
  .object({
    takeId: z.uuid(),
    startMs: z.number().int().min(0).max(voiceDurationLimit),
    endMs: z.number().int().positive().max(voiceDurationLimit),
  })
  .refine((cut) => cut.startMs < cut.endMs, 'A cut needs a positive length.');
export type VoiceCut = z.infer<typeof voiceCutSchema>;
export const voiceCutLimit = 100;
export const voiceCutsSchema = z
  .array(voiceCutSchema)
  .min(1)
  .max(voiceCutLimit)
  .refine(
    (cuts) => cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0) <= voiceDurationLimit,
    'A voice track must be no longer than one hour.',
  );
