import { z } from 'zod';
import { voiceLinkInputsSchema } from './voice-link';
import { transcriptReferenceSchema } from './transcript';
import { voiceTakeSchema, voiceTakeLimit } from './voice-take';
import { projectImageSchema, projectImageLimit } from './project-image';
import { referenceSourcesSchema } from './reference-sources';
import { transitionDefinitionSchema, transitionDraftSchema } from './transition';
import { fontSchema, fontCreditSchema } from './fonts';
import { presentationThemeSchema, defaultPresentationTheme } from './presentation-theme';
import { sceneDraftSchema } from './scene-draft';
import {
  sceneDefinitionProblem,
  sceneDefinitionSchema,
  sceneInstanceSchema,
  sceneValuesSchema,
  validSceneValues,
} from './scene-definition';
import { textScenePropsSchema } from './text-scene';
import { mediaPatchSchema, mediaSchema } from './media';
import { connectedStageSchema, connectedStepsSchema } from './connected-stage';

export const slideSchema = textScenePropsSchema.extend({
  id: z.uuid(),
  scene: sceneInstanceSchema.nullable().optional(),
  media: mediaSchema.nullable().optional(),
  stage: connectedStageSchema.optional(),
});
export const projectSchema = z
  .object({
    transition: transitionDefinitionSchema.optional(),
    transitionDraft: transitionDraftSchema.optional(),
    fonts: z.array(fontSchema).max(16).optional(),
    takes: z.array(voiceTakeSchema).max(voiceTakeLimit).optional(),
    images: z.array(projectImageSchema).max(projectImageLimit).optional(),
    theme: presentationThemeSchema.optional(),
    drafts: z.record(z.uuid(), sceneDraftSchema).optional(),
    scenes: z
      .record(z.uuid(), sceneDefinitionSchema)
      .refine((scenes) => Object.keys(scenes).length <= 32)
      .optional(),
    sources: referenceSourcesSchema.optional(),
    schemaVersion: z.literal(1),
    id: z.uuid(),
    name: z.string().min(1).max(200),
    slides: z.array(slideSchema).min(1).max(200),
  })
  .superRefine((project, context) => {
    const ids = new Set(project.fonts?.map((font) => font.id));
    if (
      ids.size !== (project.fonts?.length ?? 0) ||
      project.slides.some((slide) => slide.media && ids.has(slide.media.id)) ||
      [project.theme?.bodyFont, project.theme?.monoFont].some(
        (font) => font && !['manrope', 'plex'].includes(font) && !ids.has(font),
      )
    )
      context.addIssue({
        code: 'custom',
        message: 'Selected fonts must be registered in this project.',
      });
    const imageIds = new Set(project.images?.map((image) => image.id));
    if (
      imageIds.size !== (project.images?.length ?? 0) ||
      [...imageIds].some((id) => ids.has(id)) ||
      project.slides.some((slide) => slide.media && imageIds.has(slide.media.id))
    )
      context.addIssue({ code: 'custom', message: 'Project image IDs must be unique.' });
    const takeIds = new Set(project.takes?.map((take) => take.id));
    if (
      takeIds.size !== (project.takes?.length ?? 0) ||
      [...takeIds].some((id) => ids.has(id) || imageIds.has(id)) ||
      project.slides.some((slide) => slide.media && takeIds.has(slide.media.id))
    )
      context.addIssue({ code: 'custom', message: 'Voice take IDs must be unique.' });
    const transcriptIds = new Set<string>();
    project.takes?.forEach(({ transcriptId }) => {
      if (!transcriptId) return;
      if (
        transcriptIds.has(transcriptId) ||
        takeIds.has(transcriptId) ||
        imageIds.has(transcriptId) ||
        ids.has(transcriptId) ||
        project.slides.some((slide) => slide.media?.id === transcriptId)
      )
        context.addIssue({
          code: 'custom',
          message: 'Each transcript must belong to one take and have a unique ID.',
        });
      transcriptIds.add(transcriptId);
    });
    Object.entries(project.scenes ?? {}).forEach(([id, definition]) => {
      const problem = sceneDefinitionProblem(definition);
      if (problem || id !== definition.id)
        context.addIssue({
          code: 'custom',
          message: problem ?? 'Scene definition IDs must match their registration.',
          path: ['scenes', id],
        });
    });
    project.slides.forEach((slide) => {
      slide.stage?.links?.forEach((link) => {
        const stage = slide.stage;
        const phrase = stage?.phrases?.find(({ id }) => id === link.phraseId);
        if (
          !stage?.steps.slice(1).some(({ id }) => id === link.stepId) ||
          (!link.needsCheck &&
            (!phrase ||
              link.wordPosition < phrase.firstWord ||
              link.wordPosition > phrase.lastWord))
        )
          context.addIssue({
            code: 'custom',
            message: 'Voice links need valid step and phrase identities.',
          });
      });
      slide.stage?.phrases?.forEach((phrase) => {
        const take = project.takes?.find(({ id }) => id === phrase.takeId);
        if (
          take?.transcriptWordCount === undefined ||
          phrase.lastWord >= take.transcriptWordCount ||
          phrase.endMs > take.durationMs
        )
          context.addIssue({
            code: 'custom',
            message: 'Approved phrases need valid take words and times.',
          });
      });
      if (slide.layout === 'process' && slide.reveals.length > 6)
        context.addIssue({
          code: 'custom',
          message: 'A process diagram supports at most six stages.',
        });
      if (!slide.scene) {
        if (slide.stage)
          context.addIssue({ code: 'custom', message: 'A connected stage needs a custom scene.' });
        return;
      }
      const definition = project.scenes?.[slide.scene.definitionId];
      if (!definition || !validSceneValues(definition, slide.scene.properties))
        context.addIssue({
          code: 'custom',
          message: 'A custom scene needs a registered definition and valid properties.',
        });
    });
  });
export type Slide = z.infer<typeof slideSchema>;
export type Project = z.infer<typeof projectSchema>;

export function projectArchiveVersion(project: Project): 1 | 2 {
  return project.takes?.length ||
    project.images?.length ||
    project.slides.some((slide) => slide.stage !== undefined)
    ? 2
    : 1;
}
export interface ProjectSnapshot {
  sourceCatalogId: string;
  project: Project;
  revision: number;
  dirty: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  canUndo: boolean;
  canRedo: boolean;
  filePath: string | null;
}
export const editRequestSchema = z.object({
  requestId: z.string().min(1).max(100),
  expectedRevision: z.number().int().nonnegative(),
  label: z.string().min(1).max(100),
  operations: z
    .array(
      z.discriminatedUnion('type', [
        z.object({
          type: z.literal('setTransition'),
          definition: transitionDefinitionSchema.nullable(),
        }),
        z.object({
          type: z.literal('setTransitionDraft'),
          draft: transitionDraftSchema.nullable(),
        }),
        z.object({ type: z.literal('addFont'), font: fontSchema }),
        z.object({ type: z.literal('addImage'), image: projectImageSchema }),
        z.object({ type: z.literal('addTake'), take: voiceTakeSchema }),
        z.object({
          type: z.literal('setTranscript'),
          takeId: z.uuid(),
          transcript: transcriptReferenceSchema,
        }),
        z.object({ type: z.literal('replaceFont'), fontId: z.uuid(), font: fontSchema }),
        z.object({
          type: z.literal('updateFont'),
          fontId: z.uuid(),
          patch: fontCreditSchema.extend({ name: z.string().min(1).max(255).optional() }),
        }),
        z.object({ type: z.literal('setTheme'), patch: presentationThemeSchema.partial() }),
        z.object({
          type: z.literal('setSceneDraft'),
          slideId: z.uuid(),
          draft: sceneDraftSchema.nullable(),
        }),
        z.object({
          type: z.literal('updateSceneProperties'),
          slideId: z.uuid(),
          patch: sceneValuesSchema,
        }),
        z.object({
          type: z.literal('setStageSteps'),
          slideId: z.uuid(),
          steps: connectedStepsSchema.nullable(),
        }),
        z.object({
          type: z.literal('setStageLinks'),
          slideId: z.uuid(),
          links: voiceLinkInputsSchema,
        }),
        z.object({
          type: z.literal('updateSlide'),
          slideId: z.uuid(),
          patch: slideSchema.omit({ id: true, stage: true }).partial().strict(),
        }),
        z.object({
          type: z.literal('updateMedia'),
          slideId: z.uuid(),
          patch: mediaPatchSchema,
        }),
        z.object({
          type: z.literal('addSlide'),
          slide: slideSchema.omit({ stage: true }).strict(),
          index: z.number().int().nonnegative(),
        }),
        z.object({ type: z.literal('duplicateSlide'), slideId: z.uuid(), newId: z.uuid() }),
        z.object({ type: z.literal('deleteSlide'), slideId: z.uuid() }),
        z.object({
          type: z.literal('moveSlide'),
          slideId: z.uuid(),
          index: z.number().int().nonnegative(),
        }),
        z.object({ type: z.literal('renameProject'), name: z.string().min(1).max(200) }),
      ]),
    )
    .min(1)
    .max(100),
});
export type EditOperation = z.infer<typeof editRequestSchema>['operations'][number];
export type EditRequest = z.infer<typeof editRequestSchema>;

export function createProject(): Project {
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    name: 'Untitled presentation',
    // Persist new defaults so theme-less saved projects keep their original appearance.
    theme: {
      ...defaultPresentationTheme,
      background: '#ffffff',
      foreground: '#171717',
      muted: '#646464',
      accent: '#404040',
      surface: '#f2f2f2',
      border: '#d4d4d4',
    },
    slides: [
      {
        id: crypto.randomUUID(),
        title: '',
        body: '',
        layout: 'title',
        reveals: [],
      },
    ],
  };
}
