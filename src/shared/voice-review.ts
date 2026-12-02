import { z } from 'zod';
import { resultSchema } from './result';
import { voiceProposalJobSchema } from './voice-proposal';

export const voiceVersionSchema = z.enum(['current', 'proposed']);
export type VoiceVersion = z.infer<typeof voiceVersionSchema>;
export const voiceListenRequestSchema = z.object({
  proposalId: z.string().min(1).max(100),
  version: voiceVersionSchema,
});
export type VoiceListenRequest = z.infer<typeof voiceListenRequestSchema>;
export const voiceAuditionSchema = z.object({
  id: z.uuid(),
  url: z.string().startsWith('prezi-media://voice/'),
  durationMs: z.number().int().positive(),
});
export type VoiceAudition = z.infer<typeof voiceAuditionSchema>;
export const voiceApprovalRequestSchema = z.object({
  proposalId: z.string().min(1).max(100),
  auditionId: z.uuid(),
  expectedRevision: z.number().int().nonnegative(),
});
export type VoiceApprovalRequest = z.infer<typeof voiceApprovalRequestSchema>;
export const voiceProposalsResultSchema = resultSchema(z.array(voiceProposalJobSchema).max(32));
export const voiceAuditionResultSchema = resultSchema(voiceAuditionSchema);
