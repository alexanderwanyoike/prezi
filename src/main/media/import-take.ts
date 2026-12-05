import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { z } from 'zod';
import { voiceByteLimit, voiceExtension, voiceTakeSchema } from '../../shared/voice-take';
import type { VoiceTake } from '../../shared/voice-take';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import type { MediaTool } from './media-work';

const demuxers = {
  wav: 'wav',
  mp3: 'mp3',
  m4a: 'mov',
  aac: 'aac',
  flac: 'flac',
  ogg: 'ogg',
  opus: 'ogg',
  webm: 'matroska',
  '3gp': 'mov',
} as const;

const probeSchema = z.object({
  format: z.object({ duration: z.coerce.number().positive() }),
  streams: z.array(z.object({ codec_type: z.string() })),
});

export async function importTakeFile(
  path: string,
  root: string,
  tool: MediaTool,
): Promise<Result<{ take: VoiceTake; path: string }>> {
  const extension = voiceExtension.safeParse(extname(path).slice(1).toLowerCase());
  if (!extension.success) return failure('INVALID_INPUT', 'Choose a supported audio recording.');
  const id = crypto.randomUUID();
  const target = join(root, `${id}.${extension.data}`);
  let accepted = false;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0 || info.size > voiceByteLimit)
      return failure('INVALID_INPUT', 'Choose an audio file of at most 512 MiB.');
    await mkdir(root, { recursive: true });
    await copyFile(path, target);
    if ((await stat(target)).size > voiceByteLimit)
      return failure('INVALID_INPUT', 'The audio file exceeds 512 MiB.');
    const input = [
      '-protocol_whitelist',
      'file,pipe',
      '-f',
      demuxers[extension.data],
      '-i',
      target,
    ];
    const probe = await tool({
      command: 'ffprobe',
      args: [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type',
        '-of',
        'json',
        ...input,
      ],
      timeoutMs: 30000,
    });
    if (!probe.ok) return probe;
    const raw: unknown = JSON.parse(probe.value.stdout);
    const metadata = probeSchema.safeParse(raw);
    if (!metadata.success || !metadata.data.streams.some((stream) => stream.codec_type === 'audio'))
      return failure('INVALID_INPUT', 'The file has no readable audio track.');
    const take = voiceTakeSchema.safeParse({
      id,
      name: basename(path),
      extension: extension.data,
      durationMs: Math.round(metadata.data.format.duration * 1000),
    });
    if (!take.success)
      return failure('INVALID_INPUT', 'Audio recording length must be at most one hour.');
    const decoded = await tool({
      command: 'ffmpeg',
      args: ['-nostdin', '-v', 'error', '-xerror', ...input, '-map', '0:a:0', '-f', 'null', '-'],
      timeoutMs: 120000,
    });
    if (!decoded.ok) return decoded;
    accepted = true;
    return { ok: true, value: { take: take.data, path: target } };
  } catch {
    return failure('IO_ERROR', 'Could not read the local audio recording.');
  } finally {
    if (!accepted) await rm(target, { force: true }).catch(() => undefined);
  }
}
