import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { audioInputArgs } from '../media/audio-input';
import type { MediaTool, MediaWork } from '../media/media-work';
import { failure } from '../../shared/result';
import type { Result } from '../../shared/result';
import { planVoiceCuts } from './voice-cut-plan';
import type { PlannedCut, VoiceJoinInput } from './voice-cut-plan';

const samplesPerMs = 48;
const fadeSamples = 5 * samplesPerMs;
const sampleRate = 48000;
const probeSchema = z.object({
  streams: z
    .array(
      z.object({
        duration_ts: z.number().int(),
        sample_rate: z.literal(String(sampleRate)),
        channels: z.literal(1),
        codec_name: z.literal('pcm_s16le'),
      }),
    )
    .length(1),
});

export interface JoinedVoice {
  path: string;
  durationMs: number;
  dispose: () => Promise<void>;
}

function cutFilter(cut: PlannedCut): string {
  const start = cut.startMs * samplesPerMs;
  const end = cut.endMs * samplesPerMs;
  const length = end - start;
  const fade = Math.min(fadeSamples, Math.floor(length / 2));
  return [
    'aresample=48000',
    'aformat=sample_fmts=s16:channel_layouts=mono',
    `atrim=start_sample=${String(start)}:end_sample=${String(end)}`,
    'asetpts=PTS-STARTPTS',
    `afade=t=in:start_sample=0:nb_samples=${String(fade)}`,
    `afade=t=out:start_sample=${String(length - fade)}:nb_samples=${String(fade)}`,
  ].join(',');
}

export async function joinVoiceWithTool(
  tool: MediaTool,
  input: VoiceJoinInput,
  signal: AbortSignal,
): Promise<Result<JoinedVoice>> {
  const cancelled = () => signal.aborted;
  const planned = planVoiceCuts(input);
  if (!planned.ok) return planned;
  if (cancelled()) return failure('CANCELLED', 'Voice joining cancelled.');
  let directory: string | undefined;
  let keep = false;
  try {
    const available = await Promise.allSettled(planned.value.map(({ path }) => access(path)));
    if (available.some((result) => result.status === 'rejected'))
      return failure('NOT_FOUND', 'A voice recording file is missing.');
    const target = await mkdtemp(join(tmpdir(), 'prezi-joined-voice-'));
    directory = target;
    const parts = planned.value.map((_, index) => `part-${String(index)}.wav`);
    const cut = await planned.value.reduce<Promise<Result<void>>>(
      (previous, phrase, index) =>
        previous.then(async (result) => {
          if (!result.ok) return result;
          if (cancelled()) return failure('CANCELLED', 'Voice joining cancelled.');
          const part = parts[index];
          if (!part) return failure('IO_ERROR', 'Missing temporary audio name.');
          const encoded = await tool({
            command: 'ffmpeg',
            args: [
              '-nostdin',
              '-v',
              'error',
              '-xerror',
              ...audioInputArgs(phrase.extension, phrase.path),
              '-map',
              '0:a:0',
              '-af',
              cutFilter(phrase),
              '-c:a',
              'pcm_s16le',
              join(target, part),
            ],
            timeoutMs: 120000,
          });
          return encoded.ok ? { ok: true, value: undefined } : encoded;
        }),
      Promise.resolve({ ok: true, value: undefined }),
    );
    if (!cut.ok) return cut;
    const list = join(target, 'parts.txt');
    await writeFile(list, parts.map((part) => `file '${part}'`).join('\n'), { mode: 0o600 });
    const output = join(target, 'voice.wav');
    const combined = await tool({
      command: 'ffmpeg',
      args: [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'concat',
        '-safe',
        '1',
        '-i',
        list,
        '-c:a',
        'pcm_s16le',
        output,
      ],
      timeoutMs: 120000,
    });
    if (!combined.ok) return combined;
    const checked = await tool({
      command: 'ffprobe',
      args: [
        '-v',
        'error',
        '-show_entries',
        'stream=duration_ts,sample_rate,channels,codec_name',
        '-of',
        'json',
        output,
      ],
      timeoutMs: 30000,
    });
    if (!checked.ok) return checked;
    const raw: unknown = JSON.parse(checked.value.stdout);
    const probe = probeSchema.safeParse(raw);
    const durationMs = planned.value.reduce(
      (sum, phrase) => sum + phrase.endMs - phrase.startMs,
      0,
    );
    if (!probe.success || probe.data.streams[0]?.duration_ts !== durationMs * samplesPerMs)
      return failure('IO_ERROR', 'The joined voice length does not match its planned cuts.');
    await Promise.all(
      [...parts, 'parts.txt'].map((part) => rm(join(target, part), { force: true })),
    );
    if (cancelled()) return failure('CANCELLED', 'Voice joining cancelled.');
    keep = true;
    return {
      ok: true,
      value: {
        path: output,
        durationMs,
        dispose: () => rm(target, { recursive: true, force: true }),
      },
    };
  } catch {
    return failure('IO_ERROR', 'Could not join the voice recordings.');
  } finally {
    if (directory && !keep)
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
export function joinVoice(
  work: MediaWork,
  input: VoiceJoinInput,
  signal: AbortSignal,
  started?: () => void,
): Promise<Result<JoinedVoice>> {
  return work.run((tool) => joinVoiceWithTool(tool, input, signal), signal, started);
}
