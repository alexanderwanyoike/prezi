import { stageFrameLimit } from '../../shared/presentation/stage-clock';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export type FrameReader = (frame: number, signal: AbortSignal) => Promise<Result<Buffer>>;
export type FrameSink = (
  frame: number,
  bytes: Buffer,
  signal: AbortSignal,
) => Promise<Result<void>>;

export function streamFrames(
  count: number,
  capture: FrameReader,
  send: FrameSink,
  signal: AbortSignal,
  progress: (completed: number) => void = () => undefined,
): Promise<Result<number>> {
  if (!Number.isSafeInteger(count) || count < 1 || count > stageFrameLimit + 1)
    return Promise.resolve(failure('INVALID_INPUT', 'Invalid export frame count.'));
  if (signal.aborted) return Promise.resolve(failure('CANCELLED', 'Frame capture was cancelled.'));
  return new Promise((resolve) => {
    let frame = 0;
    let finished = false;
    let abort: () => void = () => undefined;
    const isFinished = () => finished;
    const finish = (result: Result<number>) => {
      if (isFinished()) return;
      finished = true;
      signal.removeEventListener('abort', abort);
      resolve(result);
    };
    abort = () => {
      finish(failure('CANCELLED', 'Frame capture was cancelled.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    const next = (): void => {
      if (finished || signal.aborted) return;
      void capture(frame, signal)
        .then(async (image) => {
          if (isFinished()) return;
          if (!image.ok) {
            finish(image);
            return;
          }
          const sent = await send(frame, image.value, signal);
          if (isFinished()) return;
          if (!sent.ok) {
            finish(sent);
            return;
          }
          frame += 1;
          progress(frame);
          if (frame === count) finish({ ok: true, value: frame });
          else next();
        })
        .catch(() => {
          finish(failure('IO_ERROR', 'Frame capture or output failed.'));
        });
    };
    next();
  });
}
