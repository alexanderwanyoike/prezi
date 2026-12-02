import { z } from 'zod';

export const voiceExtensions = [
  'wav',
  'mp3',
  'm4a',
  'aac',
  'flac',
  'ogg',
  'opus',
  'webm',
  '3gp',
] as const;
export const voiceExtension = z.enum(voiceExtensions);
export const voiceTakeLimit = 32;
export const voiceByteLimit = 512 * 1024 * 1024;
export const voiceDurationLimit = 3600000;
export const transcriptWordLimit = 25000;
export const voiceTakeSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(255),
    extension: voiceExtension,
    durationMs: z.number().int().positive().max(voiceDurationLimit),
    transcriptId: z.uuid().optional(),
    transcriptWordCount: z.number().int().min(0).max(transcriptWordLimit).optional(),
  })
  .refine((take) => (take.transcriptId === undefined) === (take.transcriptWordCount === undefined));
export type VoiceTake = z.infer<typeof voiceTakeSchema>;
