import type { Writable } from 'node:stream';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

export type MediaInput = (
  write: (bytes: Buffer) => Promise<Result<void>>,
  signal: AbortSignal,
) => Promise<Result<void>>;

export function writeMediaInput(
  stream: Writable,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<Result<void>> {
  if (signal.aborted) return Promise.resolve(failure('CANCELLED', 'Media input cancelled.'));
  if (stream.destroyed || stream.writableEnded)
    return Promise.resolve(failure('IO_ERROR', 'The media tool closed its input.'));
  return new Promise((resolve) => {
    const abort = () => {
      resolve(failure('CANCELLED', 'Media input cancelled.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    stream.write(bytes, (error) => {
      signal.removeEventListener('abort', abort);
      resolve(
        error
          ? failure('IO_ERROR', 'The media tool rejected its input.')
          : { ok: true, value: undefined },
      );
    });
  });
}
