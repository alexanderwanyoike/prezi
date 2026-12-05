import { expect, test, vi } from 'vitest';
import { resolve } from 'node:path';
import { ExportJobs } from './export-jobs';
import type { ExportOutcome } from './export-voice-scene';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

test('guards the revision, retries one export, reports progress and cancels queued work', async () => {
  let finish: (value: Result<ExportOutcome>) => void = () => undefined;
  const execute = vi.fn(
    (
      _,
      signal: AbortSignal,
      progress: (frames: number, total: number) => void,
      started: () => void,
    ) => {
      started();
      progress(10, 30);
      return new Promise<Result<ExportOutcome>>((done) => {
        finish = done;
        signal.addEventListener(
          'abort',
          () => {
            done(failure('CANCELLED', 'Cancelled'));
          },
          { once: true },
        );
      });
    },
  );
  const jobs = new ExportJobs(() => 4, execute);
  const request = {
    requestId: 'export:1',
    expectedRevision: 4,
    slideId: crypto.randomUUID(),
    path: resolve('video.mp4'),
  };
  expect(jobs.submit({ ...request, expectedRevision: 3 })).toMatchObject({
    ok: false,
    error: { code: 'CONFLICT' },
  });
  expect(jobs.submit(request)).toMatchObject({ ok: true, value: { state: 'queued' } });
  expect(jobs.submit(request)).toMatchObject({ ok: true, value: { state: 'queued' } });
  expect(jobs.submit({ ...request, path: resolve('other.mp4') })).toMatchObject({
    ok: false,
    error: { code: 'REQUEST_REUSED' },
  });
  expect(jobs.submit({ ...request, requestId: 'export:2' })).toMatchObject({
    ok: false,
    error: { code: 'CONFLICT' },
  });
  await vi.waitFor(() => {
    expect(jobs.read(request.requestId)).toMatchObject({
      ok: true,
      value: { state: 'running', frames: 10, totalFrames: 30 },
    });
  });
  expect(execute).toHaveBeenCalledTimes(1);
  jobs.cancel(request.requestId);
  await vi.waitFor(() => {
    expect(jobs.read(request.requestId)).toMatchObject({ ok: true, value: { state: 'cancelled' } });
  });
  expect(jobs.submit({ ...request, requestId: 'export:2' })).toMatchObject({ ok: true });
  await vi.waitFor(() => {
    expect(execute).toHaveBeenCalledTimes(2);
  });
  finish({
    ok: true,
    value: {
      path: request.path,
      frames: 30,
      elapsedMs: 1000,
      encoderPeakBytes: 10,
      scenePeakBytes: 10,
    },
  });
  await vi.waitFor(() => {
    expect(jobs.read('export:2')).toMatchObject({
      ok: true,
      value: { state: 'complete', frames: 30 },
    });
  });
  await jobs.dispose();
});
