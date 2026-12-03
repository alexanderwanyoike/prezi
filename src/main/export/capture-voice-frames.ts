import type { FrozenVoiceScene } from './freeze-voice-scene';
import type { FrameSink } from './frame-sequence';
import { streamFrames } from './frame-sequence';
import { withIsolatedRenderer } from '../rendering/with-isolated-renderer';
import { seekConnectedFrame, waitForConnectedFrame } from '../rendering/connected-frame';
import { voicePreviewPlan } from '../../shared/presentation/voice-timeline';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { captureResources } from './capture-resources';
import type { CaptureResources } from './capture-resources';

export const exportWidth = 1920;
export const exportHeight = 1080;
export const exportFrameBytes = exportWidth * exportHeight * 4;
export interface FrameCaptureResult extends CaptureResources {
  frames: number;
  elapsedMs: number;
}

export async function captureVoiceFrames(
  frozen: FrozenVoiceScene,
  signal: AbortSignal,
  editorPid: number,
  sink: FrameSink,
  progress?: (completed: number) => void,
): Promise<Result<FrameCaptureResult>> {
  const { project, timeline } = frozen;
  const slide = project.slides.find(({ id }) => id === frozen.slideId);
  const definition = project.scenes?.[slide?.scene?.definitionId ?? ''];
  if (!slide?.stage || !definition)
    return failure('INVALID_INPUT', 'The frozen connected scene is missing.');
  const initial = voicePreviewPlan(timeline, 0);
  if (!initial.ok) return initial;
  const started = performance.now();
  return withIsolatedRenderer(
    signal,
    {
      width: exportWidth,
      height: exportHeight,
      zoomFactor: 1,
      useContentSize: true,
      frameRate: 60,
      editorPid,
      deadline: Math.min(86_400_000, 20_000 + timeline.frameCount * 2000),
      inactivityMs: 15000,
      cancelled: 'Frame capture was cancelled.',
      timeout: { code: 'IO_ERROR', message: 'The export renderer stopped making progress.' },
      failed: { code: 'IO_ERROR', message: 'The export renderer could not finish.' },
    },
    async (window, control) => {
      const initialProbe = { probeId: crypto.randomUUID(), frame: 0 };
      const state = {
        assetSnapshotId: frozen.assets.id,
        theme: project.theme,
        fonts: project.fonts?.map(({ id, name, extension }) => ({ id, name, extension })),
        images: project.images?.map(({ id, name }) => ({ id, name })),
        title: slide.title,
        body: slide.body,
        reveal: 0,
        reveals: slide.reveals,
        stage: { steps: slide.stage?.steps, clock: initial.value.clock, playing: false },
        probeId: initialProbe.probeId,
        properties: slide.scene?.properties ?? {},
        media: slide.media ?? null,
        active: false,
        autoplay: false,
        editing: false,
        pending: false,
        selectedLayer: null,
      };
      const message = { type: 'prezi:load', code: definition.code, definition, state };
      await window.webContents.executeJavaScript(
        `window.postMessage(${JSON.stringify(message)},'*');`,
      );
      const ready = await waitForConnectedFrame(window, initialProbe, control.signal);
      if (!ready.ok) return ready;
      control.progress();
      const result = await streamFrames(
        timeline.frameCount,
        async (frame) => {
          if (frame % 30 === 0) {
            const resources = await captureResources(window.webContents.mainFrame.osProcessId);
            if (!resources.ok) return resources;
          }
          if (frame > 0) {
            const exact = await seekConnectedFrame(window, frame, control.signal);
            if (!exact.ok) return exact;
          }
          const native = await window.webContents.capturePage(undefined, {
            stayHidden: true,
            stayAwake: true,
          });
          if (native.isEmpty()) return failure('IO_ERROR', 'The requested frame was empty.');
          const { width, height } = native.getSize();
          if (Math.abs(width / height - exportWidth / exportHeight) > 0.002)
            return failure('IO_ERROR', 'The export renderer has the wrong aspect ratio.');
          const image =
            width === exportWidth && height === exportHeight
              ? native
              : native.resize({ width: exportWidth, height: exportHeight, quality: 'good' });
          const bytes = image.toBitmap();
          if (bytes.length !== exportFrameBytes)
            return failure('IO_ERROR', 'The requested frame has the wrong dimensions.');
          return { ok: true, value: bytes };
        },
        sink,
        control.signal,
        (completed) => {
          control.progress();
          progress?.(completed);
        },
      );
      if (!result.ok) return result;
      const resources = await captureResources(window.webContents.mainFrame.osProcessId);
      if (!resources.ok) return resources;
      return {
        ok: true,
        value: { ...resources.value, frames: result.value, elapsedMs: performance.now() - started },
      };
    },
  );
}
