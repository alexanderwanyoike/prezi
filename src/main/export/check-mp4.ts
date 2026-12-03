import { z } from 'zod';
import type { MediaTool } from '../media/media-work';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';

const stream = z.object({
  codec_type: z.string(),
  codec_name: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  pix_fmt: z.string().optional(),
  avg_frame_rate: z.string().optional(),
  nb_frames: z.string().optional(),
  nb_read_frames: z.string().optional(),
  duration: z.coerce.number().finite(),
  start_time: z.coerce.number().finite(),
  sample_rate: z.string().optional(),
});
const probeSchema = z.object({
  streams: z.array(stream).length(2),
  format: z.object({ duration: z.coerce.number().finite() }),
});

export async function checkMp4(
  tool: MediaTool,
  path: string,
  frames: number,
  durationMs: number,
): Promise<Result<void>> {
  const result = await tool({
    command: 'ffprobe',
    args: [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames,nb_read_frames,duration,start_time,sample_rate:format=duration',
      '-of',
      'json',
      path,
    ],
    timeoutMs: Math.min(86400000, 60000 + frames * 100),
  });
  if (!result.ok) return result;
  try {
    const raw: unknown = JSON.parse(result.value.stdout);
    const parsed = probeSchema.safeParse(raw);
    if (!parsed.success) return failure('IO_ERROR', 'The video file has invalid metadata.');
    const video = parsed.data.streams.find(({ codec_type: type }) => type === 'video');
    const audio = parsed.data.streams.find(({ codec_type: type }) => type === 'audio');
    const seconds = durationMs / 1000;
    const videoSeconds = frames / 30;
    if (
      !video ||
      !audio ||
      video.codec_name !== 'h264' ||
      video.pix_fmt !== 'yuv420p' ||
      video.width !== 1920 ||
      video.height !== 1080 ||
      video.avg_frame_rate !== '30/1' ||
      Number(video.nb_frames) !== frames ||
      Number(video.nb_read_frames) !== frames ||
      audio.codec_name !== 'aac' ||
      audio.sample_rate !== '48000' ||
      Math.abs(video.duration - videoSeconds) > 0.001 ||
      Math.abs(audio.duration - seconds) > 0.1 ||
      Math.abs(video.start_time - audio.start_time) > 0.1 ||
      Math.abs(video.duration - audio.duration) > 0.1 ||
      Math.abs(parsed.data.format.duration - seconds) > 0.1
    )
      return failure(
        'IO_ERROR',
        'The exported video does not match the planned voice and frame timeline.',
      );
    return { ok: true, value: undefined };
  } catch {
    return failure('IO_ERROR', 'Could not read the exported video metadata.');
  }
}
