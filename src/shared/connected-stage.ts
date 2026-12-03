import { z } from 'zod';
import { voiceLinksSchema } from './voice-link';
import { voicePhrasesSchema } from './voice-phrase';

const cameraCoordinate = z.number().min(-100_000).max(100_000);
export const cameraPositionSchema = z.object({
  x: cameraCoordinate,
  y: cameraCoordinate,
  zoom: z.number().min(0.1).max(8),
});

export const connectedStepSchema = z.object({
  id: z.uuid(),
  name: z
    .string()
    .min(1)
    .max(200)
    .refine((name) => name.trim().length > 0),
  camera: cameraPositionSchema,
  moveMs: z.number().int().min(0).max(3_600_000),
  holdMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const connectedStepsSchema = z
  .array(connectedStepSchema)
  .min(1)
  .max(100)
  .refine((steps) => steps[0]?.moveMs === 0, 'The opening view must have a move time of zero.')
  .refine(
    (steps) => new Set(steps.map(({ id }) => id)).size === steps.length,
    'Connected step IDs must be unique.',
  );

export const connectedStageSchema = z.object({
  steps: connectedStepsSchema,
  phrases: voicePhrasesSchema.optional(),
  links: voiceLinksSchema.optional(),
});

export type ConnectedStage = z.infer<typeof connectedStageSchema>;
export type ConnectedStep = z.infer<typeof connectedStepSchema>;
