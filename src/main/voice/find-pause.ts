import type { MediaTool } from '../media/media-work';
import { audioInputArgs } from '../media/audio-input';
import type { VoiceTake } from '../../shared/voice-take';
import type { Result } from '../../shared/result';

const minimumPauseMs = 80;

export async function findPause(
  tool: MediaTool,
  path: string,
  extension: VoiceTake['extension'],
  fromMs: number,
  toMs: number,
  wordMs: number,
): Promise<Result<number | null>> {
  if (toMs - fromMs < minimumPauseMs) return { ok: true, value: null };
  const duration = (toMs - fromMs) / 1000;
  const measured = await tool({
    command: 'ffmpeg',
    args: [
      '-nostdin',
      '-hide_banner',
      '-v',
      'info',
      '-ss',
      String(fromMs / 1000),
      ...audioInputArgs(extension, path),
      '-map',
      '0:a:0',
      '-af',
      `atrim=duration=${String(duration)},asetpts=PTS-STARTPTS,silencedetect=n=-40dB:d=0.08`,
      '-t',
      String(duration),
      '-f',
      'null',
      '-',
    ],
    timeoutMs: 30000,
  });
  if (!measured.ok) return measured;
  let start: number | undefined;
  const pauses: number[] = [];
  [...measured.value.stderr.matchAll(/silence_(start|end):\s+(-?\d+(?:\.\d+)?)/g)].forEach(
    (match) => {
      const kind = match[1];
      const time = Number(match[2]) * 1000 + fromMs;
      if (!Number.isFinite(time)) return;
      if (kind === 'start') start = Math.max(fromMs, Math.min(toMs, time));
      else if (start !== undefined) {
        const end = Math.max(fromMs, Math.min(toMs, time));
        if (end - start >= minimumPauseMs - 1) pauses.push(Math.round((start + end) / 2));
        start = undefined;
      }
    },
  );
  const closest = pauses.sort(
    (left, right) => Math.abs(left - wordMs) - Math.abs(right - wordMs) || left - right,
  )[0];
  return { ok: true, value: closest ?? null };
}
