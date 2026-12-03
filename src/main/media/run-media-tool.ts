import { spawn, execFile } from 'node:child_process';
import { failure } from '../../shared/result';
import type { AppError, Result } from '../../shared/result';
import type { MediaInput } from './media-input';
import { writeMediaInput } from './media-input';
import { locateMediaTool } from './media-tool-path';
import {
  mediaMemory,
  mediaUnitArgs,
  mediaUnitProperty,
  releaseMediaUnit,
  stopMediaUnit,
} from './media-unit';

export interface MediaToolRequest {
  command: string;
  args: readonly string[];
  timeoutMs: number;
  memoryMb?: number;
  input?: MediaInput;
}

export interface MediaToolOutput {
  stdout: string;
  stderr: string;
  elapsedMs: number;
  peakBytes: number | null;
}

const outputLimit = 1024 * 1024;
const errorLimit = 16 * 1024;

export async function runMediaTool(
  request: MediaToolRequest,
  signal: AbortSignal,
): Promise<Result<MediaToolOutput>> {
  const cancelled = () => signal.aborted;
  if (cancelled()) return failure('CANCELLED', 'Media work was cancelled.');
  const memoryMb = request.memoryMb ?? 1024;
  if (
    !Number.isSafeInteger(memoryMb) ||
    memoryMb < 32 ||
    memoryMb > 1024 ||
    !Number.isSafeInteger(request.timeoutMs) ||
    request.timeoutMs <= 0 ||
    request.timeoutMs > 86_400_000
  )
    return failure('INVALID_INPUT', 'The media tool limits are invalid.');
  const executable = await locateMediaTool(request.command);
  if (!executable.ok) return executable;
  if (cancelled()) return failure('CANCELLED', 'Media work was cancelled.');

  const unit =
    process.platform === 'linux' ? `prezi-media-${crypto.randomUUID()}.service` : undefined;
  const command = unit ? 'systemd-run' : executable.value;
  const args = unit
    ? [...mediaUnitArgs(unit, memoryMb, request.timeoutMs), executable.value, ...request.args]
    : [...request.args];
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      detached: !unit && process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stopped: AppError | undefined;
    let launchError: Error | undefined;
    let stdoutBytes = 0;
    const output: Buffer[] = [];
    let stderr = '';
    let peakBytes: number | null = null;
    let group: string | null = null;
    let monitoring: Promise<void> | undefined;
    let closed = false;
    const inputController = new AbortController();
    let inputTimer: ReturnType<typeof setTimeout> | undefined;
    let inputTask: Promise<void> | undefined;

    const stop = async (): Promise<void> => {
      if (unit) {
        await stopMediaUnit(unit);
      } else if (!closed && child.pid) {
        try {
          if (process.platform === 'win32')
            execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => undefined);
          else process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill();
        }
      }
    };
    const requestStop = (code: AppError['code'], message: string): void => {
      if (stopped) return;
      stopped = { code, message };
      inputController.abort();
      void stop();
    };
    const refreshInput = (): void => {
      if (inputTimer) clearTimeout(inputTimer);
      inputTimer = setTimeout(() => {
        requestStop('IO_ERROR', 'The media tool stopped making input progress.');
      }, 30000);
    };
    child.stdin.on('error', () => {
      if (request.input && !closed) requestStop('IO_ERROR', 'The media tool closed its input.');
    });
    if (request.input) {
      const produce = request.input;
      refreshInput();
      inputTask = Promise.resolve()
        .then(() =>
          produce(async (bytes) => {
            const written = await writeMediaInput(child.stdin, bytes, inputController.signal);
            if (written.ok) refreshInput();
            return written;
          }, inputController.signal),
        )
        .then((result) => {
          if (inputTimer) clearTimeout(inputTimer);
          if (!result.ok) requestStop(result.error.code, result.error.message);
          else if (!closed) child.stdin.end();
        })
        .catch(() => {
          requestStop('IO_ERROR', 'The media input producer failed.');
        });
    } else {
      child.stdin.end();
    }
    const sample = async (): Promise<void> => {
      if (!unit) return;
      if (stopped) {
        await stop();
        return;
      }
      group ??= await mediaUnitProperty(unit, 'ControlGroup');
      if (!group) return;
      const memory = await mediaMemory(group);
      if (!memory) return;
      peakBytes = Math.max(peakBytes ?? 0, memory.peakBytes);
      if (memory.limitHit)
        requestStop('MEDIA_MEMORY_LIMIT', 'The media tool reached its memory limit.');
    };
    const tick = (): void => {
      if (monitoring) return;
      monitoring = sample().finally(() => {
        monitoring = undefined;
      });
    };
    const interval = setInterval(tick, 100);
    tick();
    const abort = () => {
      requestStop('CANCELLED', 'Media work was cancelled.');
    };
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => {
      requestStop('MEDIA_TIMEOUT', 'The media tool exceeded its time limit.');
    }, request.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > outputLimit)
        requestStop('MEDIA_OUTPUT_LIMIT', 'The media tool output exceeded its limit.');
      else output.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < errorLimit)
        stderr += chunk.toString('utf8').slice(0, errorLimit - stderr.length);
    });
    child.on('error', (error) => {
      launchError = error;
    });
    child.on('close', (code) => {
      closed = true;
      inputController.abort();
      if (inputTimer) clearTimeout(inputTimer);
      clearTimeout(timer);
      clearInterval(interval);
      signal.removeEventListener('abort', abort);
      const finish = async (): Promise<Result<MediaToolOutput>> => {
        await inputTask;
        await monitoring;
        const status = unit ? await mediaUnitProperty(unit, 'Result') : null;
        if (unit) {
          if (stopped) await stopMediaUnit(unit);
          await releaseMediaUnit(unit);
        }
        if (cancelled()) return failure('CANCELLED', 'Media work was cancelled.');
        if (stopped) return { ok: false, error: stopped };
        if (status === 'oom-kill')
          return failure('MEDIA_MEMORY_LIMIT', 'The media tool reached its memory limit.');
        if (status === 'timeout')
          return failure('MEDIA_TIMEOUT', 'The media tool exceeded its time limit.');
        if (launchError || code !== 0)
          return failure(
            'MEDIA_TOOL_FAILED',
            `The media tool failed. ${launchError?.message ?? stderr.trim()}`,
          );
        return {
          ok: true,
          value: {
            stdout: Buffer.concat(output).toString('utf8'),
            stderr,
            elapsedMs: Math.round(performance.now() - started),
            peakBytes,
          },
        };
      };
      void finish().then(resolve);
    });
    if (signal.aborted) abort();
  });
}
