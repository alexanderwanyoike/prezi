import { lstat, link, mkdtemp, rename, rm, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import type { MediaTool } from '../media/media-work';
import type { FrameSink } from './frame-sequence';
import { checkMp4 } from './check-mp4';

interface Mp4Input {
  path: string;
  audio: string;
  frames: number;
  durationMs: number;
  replaceExisting?: boolean;
}
export interface EncodedMp4 {
  path: string;
  frames: number;
  encoderPeakBytes: number | null;
}
type ProduceFrames = (sink: FrameSink, signal: AbortSignal) => Promise<Result<number>>;

export async function encodeMp4(
  tool: MediaTool,
  input: Mp4Input,
  produce: ProduceFrames,
  signal: AbortSignal,
): Promise<Result<EncodedMp4>> {
  if (!isAbsolute(input.path) || extname(input.path).toLowerCase() !== '.mp4')
    return failure('INVALID_INPUT', 'Choose an absolute MP4 file path.');
  const cancelled = () => signal.aborted;
  if (cancelled()) return failure('CANCELLED', 'Video export cancelled.');
  let directory: string | undefined;
  try {
    const existing = await lstat(input.path).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (existing && (!input.replaceExisting || !existing.isFile()))
      return failure('CONFLICT', 'The output file already exists.');
    directory = await mkdtemp(join(dirname(input.path), '.prezi-export-'));
    const temporary = join(directory, 'video.mp4');
    const result = await tool({
      command: 'ffmpeg',
      args: [
        '-nostdin',
        '-hide_banner',
        '-v',
        'error',
        '-xerror',
        '-filter_threads',
        '1',
        '-f',
        'rawvideo',
        '-pixel_format',
        'bgra',
        '-video_size',
        '1920x1080',
        '-framerate',
        '30',
        '-i',
        'pipe:0',
        '-i',
        input.audio,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'ultrafast',
        '-crf',
        '17',
        '-threads:v',
        '2',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-b:a',
        '160k',
        '-threads:a',
        '1',
        '-movflags',
        '+faststart',
        '-n',
        temporary,
      ],
      timeoutMs: Math.min(86400000, 60000 + input.frames * 2000),
      input: async (write, frameSignal) => {
        const captured = await produce((_frame, bytes) => write(bytes), frameSignal);
        if (!captured.ok) return captured;
        return captured.value === input.frames
          ? { ok: true, value: undefined }
          : failure('IO_ERROR', 'The encoder did not receive the expected frame count.');
      },
    });
    if (!result.ok) return result;
    const checked = await checkMp4(tool, temporary, input.frames, input.durationMs);
    if (!checked.ok) return checked;
    if (cancelled()) return failure('CANCELLED', 'Video export cancelled.');
    try {
      if (existing && input.replaceExisting) {
        const current = await lstat(input.path);
        if (
          current.dev !== existing.dev ||
          current.ino !== existing.ino ||
          current.mtimeMs !== existing.mtimeMs ||
          current.size !== existing.size
        )
          return failure('CONFLICT', 'The existing output file changed during export.');
        await rename(temporary, input.path);
      } else {
        const copied = await link(temporary, input.path)
          .then(() => false)
          .catch(async (error: unknown) => {
            if (
              !(error instanceof Error) ||
              !('code' in error) ||
              !['EPERM', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'EACCES'].includes(String(error.code))
            )
              throw error;
            if (cancelled()) throw new Error('Video export cancelled.');
            await copyFile(temporary, input.path, constants.COPYFILE_EXCL);
            return true;
          });
        if (copied && cancelled()) {
          const removed = await rm(input.path, { force: true }).then(
            () => true,
            () => false,
          );
          return removed
            ? failure('CANCELLED', 'Video export cancelled.')
            : failure('IO_ERROR', 'Could not remove the cancelled video export.');
        }
      }
    } catch (error) {
      if (cancelled()) return failure('CANCELLED', 'Video export cancelled.');
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        return failure('CONFLICT', 'The output file already exists.');
      throw error;
    }
    return {
      ok: true,
      value: { path: input.path, frames: input.frames, encoderPeakBytes: result.value.peakBytes },
    };
  } catch {
    return failure('IO_ERROR', 'Could not write the exported video.');
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
