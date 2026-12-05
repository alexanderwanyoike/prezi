import { expect, test, vi } from 'vitest';
import { awaitFrameReply } from './connected-frame';

test('waits for the exact frame and request even when old replies are ready', async () => {
  const request = { probeId: 'current', frame: 61 };
  const read = vi
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ state: 'ready', probeId: 'old', frame: '61' })
    .mockResolvedValueOnce({ state: 'ready', probeId: 'current', frame: '60' })
    .mockResolvedValueOnce({ state: 'ready', probeId: 'current', frame: '61' });
  expect(await awaitFrameReply(read, request, new AbortController().signal)).toMatchObject({
    ok: true,
  });
  expect(read).toHaveBeenCalledTimes(3);
});

test('fails on timeout and stops waiting after cancellation', async () => {
  const request = { probeId: 'current', frame: 61 };
  const controller = new AbortController();
  const waiting = () => Promise.resolve({ state: 'waiting' });
  expect(await awaitFrameReply(waiting, request, controller.signal, 0)).toMatchObject({
    ok: false,
    error: { code: 'IO_ERROR' },
  });
  const read = async () => {
    controller.abort();
    return waiting();
  };
  expect(await awaitFrameReply(read, request, controller.signal)).toMatchObject({
    ok: false,
    error: { code: 'CANCELLED' },
  });
});
