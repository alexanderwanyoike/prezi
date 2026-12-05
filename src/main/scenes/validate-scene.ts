import type { BrowserWindow } from 'electron';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import type { ProjectImage } from '../../shared/project-image';
import type { ProjectFont } from '../../shared/fonts';
import type { PresentationTheme } from '../../shared/presentation-theme';
import {
  stageTimeline,
  validationFrames,
  timelineClock,
} from '../../shared/presentation/stage-timeline';
import { seekConnectedFrame, waitForConnectedFrame } from '../rendering/connected-frame';
import { withIsolatedRenderer } from '../rendering/with-isolated-renderer';
import type { SceneJobRequest } from '../../shared/scene-jobs';
import type { Slide } from '../../shared/project';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

async function waitForScene(window: BrowserWindow, remaining = 150): Promise<Result<void>> {
  const input: unknown = await window.webContents.executeJavaScript(
    '({state:document.documentElement.dataset.state,error:document.documentElement.dataset.error})',
  );
  const status = z
    .object({ state: z.string().optional(), error: z.string().optional() })
    .parse(input);
  if (status.state === 'error')
    return failure('INVALID_INPUT', status.error ?? 'The scene could not render.');
  if (status.state === 'ready') return { ok: true, value: undefined };
  if (remaining === 0) return failure('INVALID_INPUT', 'The scene did not render in time.');
  await pause(20);
  return waitForScene(window, remaining - 1);
}
export async function validateScene(
  request: SceneJobRequest,
  code: string,
  slide: Slide,
  signal: AbortSignal,
  editorPid: number,
  theme?: PresentationTheme,
  fonts?: ProjectFont[],
  images?: ProjectImage[],
): Promise<Result<void>> {
  if (signal.aborted) return failure('CANCELLED', 'Scene validation was cancelled.');
  const timeline = slide.stage ? stageTimeline(slide.stage.steps) : undefined;
  if (timeline && !timeline.ok) return timeline;
  const samples = timeline?.ok ? validationFrames(timeline.value) : [];
  const first = samples[0];
  const initialRequest = first ? { probeId: crypto.randomUUID(), frame: first.frame } : undefined;
  const deadline = 20000 + (first ? samples.length * 150 : (slide.reveals.length + 1) * 12 * 100);
  return withIsolatedRenderer(
    signal,
    {
      deadline,
      frameRate: 60,
      useContentSize: false,
      editorPid,
      cancelled: 'Scene validation was cancelled.',
      timeout: {
        code: 'INVALID_INPUT',
        message: `The scene exceeded its ${(deadline / 1000).toString()}-second validation limit.`,
      },
      failed: {
        code: 'INVALID_INPUT',
        message: 'The scene renderer could not complete validation.',
      },
    },
    async (window) => {
      const state = {
        theme,
        fonts: fonts?.map(({ id, name, extension }) => ({ id, name, extension })),
        images: images?.map(({ id, name }) => ({ id, name })),
        title: slide.title,
        body: slide.body,
        reveal: 0,
        reveals: slide.reveals,
        ...(timeline?.ok && slide.stage && initialRequest
          ? {
              stage: {
                steps: slide.stage.steps,
                clock: timelineClock(timeline.value, initialRequest.frame),
                playing: false,
              },
              probeId: initialRequest.probeId,
            }
          : { probeFrame: 0 }),
        properties: request.properties,
        media: slide.media ?? null,
        editing: false,
        pending: false,
        active: false,
        autoplay: false,
        selectedLayer: null,
      };
      await window.webContents.executeJavaScript(
        `document.documentElement.dataset.state='waiting';window.postMessage(${JSON.stringify({ type: 'prezi:load', code, definition: { id: request.candidate.id, name: request.candidate.name, fields: request.candidate.fields, layers: request.candidate.layers }, state })},'*');`,
      );
      if (first && initialRequest) {
        const initial = await waitForConnectedFrame(window, initialRequest, signal);
        const identify = (sample: typeof first, result: Result<void>): Result<void> =>
          result.ok
            ? result
            : failure(
                result.error.code,
                `${sample.step.name} at ${String(sample.elapsedMs)} ms: ${result.error.message}`,
              );
        if (!initial.ok) return identify(first, initial);
        return samples.slice(1).reduce<Promise<Result<void>>>(async (previous, sample) => {
          const result = await previous;
          return result.ok
            ? identify(sample, await seekConnectedFrame(window, sample.frame, signal))
            : result;
        }, Promise.resolve(initial));
      }
      const initial = await waitForScene(window);
      if (!initial.ok) return initial;
      const probe = async (reveal: number, frame: number): Promise<Result<void>> => {
        await window.webContents.executeJavaScript(
          `document.documentElement.dataset.state='waiting';window.postMessage(${JSON.stringify({ type: 'prezi:update', state: { ...state, reveal, probeFrame: frame } })},'*');`,
        );
        const checked = await waitForScene(window);
        if (!checked.ok) return checked;
        if (frame < 11) return probe(reveal, frame + 1);
        if (reveal < slide.reveals.length) return probe(reveal + 1, 0);
        return { ok: true, value: undefined };
      };
      return await probe(0, 1);
    },
  );
}
