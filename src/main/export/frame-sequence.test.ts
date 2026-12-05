import { expect, test, vi } from 'vitest';
import { streamFrames } from './frame-sequence';
import { failure } from '../../shared/result';

test('sends numbered frames once in order and waits for a slow sink', async () => {
  const captured: number[] = [];
  const sent: number[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const controller = new AbortController();
  const result = streamFrames(
    4,
    (frame) => {
      captured.push(frame);
      return Promise.resolve({ ok: true, value: Buffer.from([frame]) });
    },
    async (frame, bytes) => {
      if (frame === 0) await gate;
      expect(bytes[0]).toBe(frame);
      sent.push(frame);
      return { ok: true, value: undefined };
    },
    controller.signal,
  );
  await vi.waitFor(() => {
    expect(captured).toEqual([0]);
  });
  expect(sent).toEqual([]);
  release();
  expect(await result).toEqual({ ok: true, value: 4 });
  expect(captured).toEqual([0, 1, 2, 3]);
  expect(sent).toEqual(captured);
});

test('stops on cancellation or capture failure without asking for another frame', async () => {
  const controller = new AbortController();
  const capture = vi.fn((frame: number) =>
    Promise.resolve({ ok: true as const, value: Buffer.from([frame]) }),
  );
  const stalled = streamFrames(
    4,
    capture,
    () =>
      new Promise(() => {
        /* Wait for cancellation. */
      }),
    controller.signal,
  );
  await vi.waitFor(() => {
    expect(capture).toHaveBeenCalledTimes(1);
  });
  controller.abort();
  expect(await stalled).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
  expect(capture).toHaveBeenCalledTimes(1);
  const sink = vi.fn(() => Promise.resolve({ ok: true as const, value: undefined }));
  expect(
    await streamFrames(
      3,
      (frame) =>
        Promise.resolve(
          frame === 1
            ? failure('IO_ERROR', 'Wrong frame')
            : { ok: true, value: Buffer.from([frame]) },
        ),
      sink,
      new AbortController().signal,
    ),
  ).toMatchObject({ ok: false, error: { code: 'IO_ERROR' } });
  expect(sink).toHaveBeenCalledTimes(1);
});
