import { z } from 'zod';
import { resultSchema } from './result';
import { voiceTimelineSchema } from './presentation/voice-timeline';
import { stageFrameLimit } from './presentation/stage-clock';

export const voicePlaybackRequestSchema = z.object({
  slideId: z.uuid(),
  expectedRevision: z.number().int().nonnegative(),
});
export type VoicePlaybackRequest = z.infer<typeof voicePlaybackRequestSchema>;
export const voiceTrackSchema = z.object({
  url: z.string().startsWith('prezi-media://voice/'),
  frameCount: z
    .number()
    .int()
    .min(1)
    .max(stageFrameLimit + 1),
});
export type VoiceTrack = z.infer<typeof voiceTrackSchema>;
export const voicePlaybackPlanSchema = z.object({
  id: z.uuid(),
  track: voiceTrackSchema,
  timeline: voiceTimelineSchema,
});
export type VoicePlaybackPlan = z.infer<typeof voicePlaybackPlanSchema>;
export const voiceTimelineResultSchema = resultSchema(voiceTimelineSchema);
export const voicePlaybackResultSchema = resultSchema(voicePlaybackPlanSchema);
