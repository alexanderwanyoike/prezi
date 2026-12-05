import type { BrowserWindow } from 'electron';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

interface FrameRequest {
  probeId: string;
  frame: number;
}

const statusSchema = z.object({
  state: z.string().optional(),
  error: z.string().optional(),
  probeId: z.string().optional(),
  frame: z.string().optional(),
});

export async function awaitFrameReply(
  read: () => Promise<unknown>,
  request: FrameRequest,
  signal: AbortSignal,
  remaining = 150,
): Promise<Result<void>> {
  if (signal.aborted) return failure('CANCELLED', 'Frame capture was cancelled.');
  const status = statusSchema.safeParse(await read());
  if (!status.success) return failure('IO_ERROR', 'The scene returned an invalid frame reply.');
  if (status.data.state === 'error')
    return failure('INVALID_INPUT', status.data.error ?? 'The scene could not render.');
  if (
    status.data.state === 'ready' &&
    status.data.probeId === request.probeId &&
    status.data.frame === String(request.frame)
  )
    return { ok: true, value: undefined };
  if (remaining === 0) return failure('IO_ERROR', 'The requested frame did not become ready.');
  await pause(20);
  return awaitFrameReply(read, request, signal, remaining - 1);
}

export function waitForConnectedFrame(
  window: BrowserWindow,
  request: FrameRequest,
  signal: AbortSignal,
) {
  return awaitFrameReply(
    async () => {
      const status: unknown = await window.webContents.executeJavaScript(
        '({state:document.documentElement.dataset.state,error:document.documentElement.dataset.error,probeId:document.documentElement.dataset.readyProbe,frame:document.documentElement.dataset.readyFrame})',
      );
      return status;
    },
    request,
    signal,
  );
}

export async function seekConnectedFrame(
  window: BrowserWindow,
  frame: number,
  signal: AbortSignal,
): Promise<Result<void>> {
  const request = { probeId: crypto.randomUUID(), frame };
  if (signal.aborted) return failure('CANCELLED', 'Frame capture was cancelled.');
  await window.webContents.executeJavaScript(
    `document.documentElement.dataset.state='waiting';window.postMessage(${JSON.stringify({ type: 'prezi:seek', ...request })},'*');`,
  );
  return waitForConnectedFrame(window, request, signal);
}
