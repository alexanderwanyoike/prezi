import { z } from 'zod';
import { voicePhrasesSchema } from './voice-phrase';
import type { VoicePhrase } from './voice-phrase';
import type { AppError } from './result';

export const voiceProposalRequestSchema = z.object({
  requestId: z.string().min(1).max(100),
  expectedRevision: z.number().int().nonnegative(),
  slideId: z.uuid(),
  phrases: voicePhrasesSchema,
});
export type VoiceProposalRequest = z.infer<typeof voiceProposalRequestSchema>;
export interface VoiceProposalJob {
  id: string;
  revision: number;
  slideId: string;
  phrases: VoicePhrase[];
  state: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled' | 'stale' | 'approved';
  durationMs?: number;
  error?: AppError;
}
