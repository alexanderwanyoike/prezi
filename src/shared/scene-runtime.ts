import { z } from 'zod';
import { presentationThemeSchema } from './presentation-theme';
import { sceneCandidateSchema, sceneValuesSchema } from './scene-definition';
import { fontSchema } from './fonts';
import { projectImageSchema, projectImageLimit } from './project-image';
import { mediaSchema, mediaPatchSchema } from './media';
import { slideSchema } from './project';
import { voiceTrackSchema } from './voice-playback';
import { connectedStepsSchema } from './connected-stage';
import { stageClockSchema, stageFrameLimit } from './presentation/stage-clock';

export const runtimeDefinitionSchema = sceneCandidateSchema.pick({
  id: true,
  name: true,
  fields: true,
  layers: true,
});
export const runtimeStateSchema = z.object({
  assetSnapshotId: z.uuid().optional(),
  fonts: z
    .array(fontSchema.pick({ id: true, name: true, extension: true }))
    .max(16)
    .optional(),
  images: z
    .array(projectImageSchema.pick({ id: true, name: true }))
    .max(projectImageLimit)
    .optional(),
  theme: presentationThemeSchema.optional(),
  title: z.string().max(200),
  body: z.string().max(10000),
  reveal: z.number().int().min(0).max(30),
  reveals: z.array(z.string().max(2000)).max(30).optional(),
  probeFrame: z.number().int().min(0).max(11).optional(),
  probeId: z.uuid().optional(),
  stage: z
    .object({
      steps: connectedStepsSchema,
      clock: stageClockSchema,
      playing: z.boolean(),
      voice: voiceTrackSchema.optional(),
    })
    .optional(),
  properties: sceneValuesSchema,
  media: mediaSchema.nullable(),
  editing: z.boolean(),
  pending: z.boolean(),
  active: z.boolean(),
  autoplay: z.boolean(),
  selectedLayer: z.string().nullable(),
});
export const runtimeMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('prezi:transition'),
    code: z.string().max(2 * 1024 * 1024),
    properties: sceneValuesSchema,
  }),
  z.object({
    type: z.literal('prezi:preset'),
    slide: slideSchema,
    slideNumber: z.number().int().min(1).max(200),
    slideCount: z.number().int().min(1).max(200),
    state: runtimeStateSchema,
  }),
  z.object({
    type: z.literal('prezi:load'),
    code: z.string().max(2 * 1024 * 1024),
    definition: runtimeDefinitionSchema,
    state: runtimeStateSchema,
  }),
  z.object({ type: z.literal('prezi:update'), state: runtimeStateSchema }),
  z.object({
    type: z.literal('prezi:seek'),
    frame: z.number().int().min(0).max(stageFrameLimit),
    probeId: z.uuid(),
  }),
]);
export const runtimeEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prezi:heartbeat') }),
  z.object({
    type: z.literal('prezi:time'),
    frame: z.number().int().min(0).max(stageFrameLimit),
    seekVersion: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('prezi:boot'), instance: z.uuid() }),
  z.object({
    type: z.literal('prezi:status'),
    state: z.enum(['ready', 'error']),
    reveal: z.number().int().min(0).max(30).optional(),
    frame: z.number().int().min(0).max(stageFrameLimit).optional(),
    probeId: z.uuid().optional(),
    message: z.string().max(2000).optional(),
  }),
  z.object({ type: z.literal('prezi:select'), layer: z.string().max(32) }),
  z.object({
    type: z.literal('prezi:edit'),
    property: z.string().max(32),
    value: z.union([z.string().max(10000), z.number(), z.boolean()]),
  }),
  z.object({
    type: z.literal('prezi:frame'),
    layer: z.string().max(32),
    patch: mediaPatchSchema.shape.frame.unwrap(),
  }),
  z.object({
    type: z.literal('prezi:key'),
    key: z.enum([' ', 'ArrowLeft', 'ArrowRight', 'Escape']),
    repeat: z.boolean(),
  }),
]);
export type RuntimeState = z.infer<typeof runtimeStateSchema>;
export type RuntimeDefinition = z.infer<typeof runtimeDefinitionSchema>;
export type RuntimeEvent = z.infer<typeof runtimeEventSchema>;
