import { z } from 'zod';
import { voiceTimelineProblemSchema } from './presentation/voice-timeline';
import { voiceLinksSchema } from './voice-link';
import { voicePhrasesSchema } from './voice-phrase';
import { appErrorSchema } from './result';

export const voiceProposalRequestSchema = z.object({
  requestId: z.string().min(1).max(100),
  expectedRevision: z.number().int().nonnegative(),
  slideId: z.uuid(),
  phrases: voicePhrasesSchema,
});
export type VoiceProposalRequest = z.infer<typeof voiceProposalRequestSchema>;
export const voiceProposalJobSchema = z.object({
  id: z.string().min(1).max(100),
  revision: z.number().int().nonnegative(),
  slideId: z.uuid(),
  phrases: voicePhrasesSchema,
  state: z.enum(['queued', 'running', 'complete', 'failed', 'cancelled', 'stale', 'approved']),
  durationMs: z.number().int().positive().optional(),
  links: voiceLinksSchema.optional(),
  linkProblems: z.array(voiceTimelineProblemSchema).max(100).optional(),
  error: appErrorSchema.optional(),
});
export type VoiceProposalJob = z.infer<typeof voiceProposalJobSchema>;
