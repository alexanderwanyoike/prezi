import { z } from 'zod';
import type { ConnectedStage } from '../connected-stage';
import type { VoicePhrase } from '../voice-phrase';
import type { TranscriptWord } from '../transcript';
import { stageFps } from './stage-clock';
import { failure } from '../result';
import type { Result } from '../result';
import type { StagePreviewPlan } from './stage-timeline';

export const voiceSyncToleranceSeconds = 0.06;

export type WordLookup = (takeId: string, position: number) => TranscriptWord | undefined;
const problemCodeSchema = z.enum([
  'NO_TRACK',
  'MISSING_LINK',
  'MISSING_PHRASE',
  'MISSING_WORD',
  'CUT_WORD',
  'NEEDS_CHECK',
  'STEP_ORDER',
]);
type ProblemCode = z.infer<typeof problemCodeSchema>;
export const voiceTimelineProblemSchema = z.object({
  stepId: z.uuid().optional(),
  code: problemCodeSchema,
  message: z.string(),
});
export type VoiceTimelineProblem = z.infer<typeof voiceTimelineProblemSchema>;
export const voiceStartSchema = z.object({
  stepId: z.uuid(),
  startMs: z.number().int().nonnegative(),
  frame: z.number().int().nonnegative(),
});
export type VoiceStart = z.infer<typeof voiceStartSchema>;
export const voiceTimelineSchema = z.object({
  durationMs: z.number().int().min(0).max(3600000),
  frameCount: z.number().int().min(0).max(108000),
  starts: z.array(voiceStartSchema).max(100),
  problems: z.array(voiceTimelineProblemSchema).max(100),
});
export type VoiceTimeline = z.infer<typeof voiceTimelineSchema>;

export function includesSpokenWord(phrase: VoicePhrase, word: TranscriptWord): boolean {
  return (
    word.position >= phrase.firstWord &&
    word.position <= phrase.lastWord &&
    word.startMs >= phrase.startMs &&
    word.endMs <= phrase.endMs
  );
}

export function voiceTimeline(stage: ConnectedStage, word: WordLookup): VoiceTimeline {
  const phrases = stage.phrases ?? [];
  const opening = stage.steps[0];
  const starts: VoiceStart[] = opening ? [{ stepId: opening.id, startMs: 0, frame: 0 }] : [];
  const problems: VoiceTimelineProblem[] = [];
  let durationMs = 0;
  const offsets = new Map(
    phrases.map((phrase) => {
      const offset = durationMs;
      durationMs += phrase.endMs - phrase.startMs;
      return [phrase.id, { phrase, offset }];
    }),
  );
  const frameCount = Math.ceil((durationMs * stageFps) / 1000);
  if (!phrases.length) problems.push({ code: 'NO_TRACK', message: 'Approve a voice track first.' });
  stage.steps.slice(1).forEach((step) => {
    const problem = (code: ProblemCode, message: string) => {
      problems.push({ stepId: step.id, code, message: `${step.name}: ${message}` });
    };
    const link = stage.links?.find(({ stepId }) => stepId === step.id);
    if (!link) {
      problem('MISSING_LINK', 'No spoken word is linked.');
      return;
    }
    const item = offsets.get(link.phraseId);
    if (!item) {
      problem('MISSING_PHRASE', 'The linked phrase is missing.');
      return;
    }
    const spoken = word(item.phrase.takeId, link.wordPosition);
    if (!spoken) {
      problem('MISSING_WORD', 'The linked word is missing.');
      return;
    }
    if (!includesSpokenWord(item.phrase, spoken)) {
      problem('CUT_WORD', 'The linked word was cut.');
      return;
    }
    if (link.needsCheck) {
      problem('NEEDS_CHECK', 'The link needs checking.');
      return;
    }
    const startMs = item.offset + spoken.startMs - item.phrase.startMs;
    const frame = Math.ceil((startMs * stageFps) / 1000);
    const previous = starts.at(-1);
    if (
      !previous ||
      startMs <= previous.startMs ||
      frame <= previous.frame ||
      frame >= frameCount
    ) {
      problem('STEP_ORDER', 'The step is not after the previous step on the voice timeline.');
      return;
    }
    starts.push({ stepId: step.id, startMs, frame });
  });
  return { durationMs, frameCount, starts, problems };
}

export function voicePreviewPlan(
  timeline: VoiceTimeline,
  voiceTimeMs: number,
): Result<StagePreviewPlan> {
  const firstProblem = timeline.problems[0];
  if (firstProblem) return failure('INVALID_INPUT', firstProblem.message);
  if (
    !Number.isSafeInteger(voiceTimeMs) ||
    voiceTimeMs < 0 ||
    voiceTimeMs > timeline.durationMs ||
    timeline.frameCount < 1
  )
    return failure('INVALID_INPUT', 'Choose a time within the voice track.');
  const frame = Math.min(timeline.frameCount - 1, Math.floor((voiceTimeMs * stageFps) / 1000));
  const step = [...timeline.starts].reverse().find((start) => start.frame <= frame);
  if (!step) return failure('INVALID_INPUT', 'The voice timeline has no opening step.');
  return {
    ok: true,
    value: {
      frame,
      stepId: step.stepId,
      timeMs: Math.round(((frame - step.frame) * 1000) / stageFps),
      clock: {
        starts: timeline.starts.map(({ stepId, frame: startFrame }) => ({
          stepId,
          frame: startFrame,
        })),
        seekFrame: frame,
        seekVersion: 0,
      },
    },
  };
}
